import {
  json,
  readJson,
  safeUrl,
  requireAdmin,
  parseJsonFromModel
} from "./_utils.js";
import { fetchTrustedHtml } from "./_source-fetch.js";

const MODEL = "@cf/meta/llama-3.1-8b-instruct-fast";
const TRUSTED = [
  "gov.in", "nic.in", "isro.gov.in", "dst.gov.in", "meity.gov.in",
  "pib.gov.in", "niti.gov.in", "education.gov.in", "dos.gov.in",
  "drdo.gov.in", "csir.res.in", "iisc.ac.in", "iit.ac.in",
  "who.int", "un.org", "worldbank.org", "oecd.org", "wto.org",
  "nature.com", "science.org", "ieee.org", "acm.org",
  "reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "afp.com", "ptinews.com", "pti.in", "npr.org", "dw.com",
  "sciencedirect.com", "cell.com", "springer.com", "link.springer.com", "plos.org", "bmj.com",
  "thelancet.com", "nejm.org", "jamanetwork.com", "academic.oup.com", "onlinelibrary.wiley.com",
  "tandfonline.com", "frontiersin.org", "mdpi.com", "cambridge.org"
];

const uid = () => crypto.randomUUID();
const hostOf = value => {
  try { return new URL(value).hostname.toLowerCase().replace(/^www\./, ""); }
  catch { return ""; }
};
const trustedHost = host => TRUSTED.some(d => host === d || host.endsWith("." + d));
const textOnly = value => String(value || "")
  .replace(/<[^>]*>/g, " ")
  .replace(/&nbsp;/gi, " ")
  .replace(/&amp;/gi, "&")
  .replace(/&quot;/gi, '"')
  .replace(/&#39;/gi, "'")
  .replace(/\s+/g, " ")
  .trim();

function safeArticleHtml(value) {
  let html = String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<(iframe|object|embed|form)[^>]*>[\s\S]*?<\/\1>/gi, "");
  html = html.replace(/<\/?([a-z0-9]+)\b[^>]*>/gi, (tag, name) => {
    const n = name.toLowerCase();
    if (!["p", "h2", "h3", "strong", "em", "ul", "ol", "li", "blockquote"].includes(n)) return "";
    return tag.startsWith("</") ? `</${n}>` : `<${n}>`;
  });
  return html.trim();
}

function extractParagraphs(html) {
  return [...String(html).matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((match, index) => {
      const raw = match[1];
      const numbers = [...raw.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1]));
      return { paragraph_no: index + 1, text: textOnly(raw), source_numbers: [...new Set(numbers)] };
    })
    .filter(p => p.text);
}

async function retrieveSource(url) {
  const fetched = await fetchTrustedHtml(url, { allowlist: TRUSTED, maxBytes: 1_000_000, timeoutMs: 9_000 });
  if (!fetched) return null;
  const finalUrl = fetched.url;
  const sourceHost = fetched.host;
  const html = fetched.body;
  const title = (html.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i)?.[1] || finalUrl)
    .replace(/<[^>]+>/g, " ").replace(/\\s+/g, " ").trim();
  const excerpt = html
    .replace(/<script[\\s\\S]*?<\\/script>/gi, " ")
    .replace(/<style[\\s\\S]*?<\\/style>/gi, " ")
    .replace(/<noscript[\\s\\S]*?<\\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\\s+/g, " ").trim().slice(0, 14000);
  if (excerpt.length < 500) return null;
  return {
    title,
    url: finalUrl,
    publisher: sourceHost,
    source_host: sourceHost,
    source_type: "trusted-web",
    excerpt,
    retrieved_at: new Date().toISOString(),
    verified: 1
  };
}

export async function onRequestOptions() {
  return json({ ok: true });
}

export async function onRequestPost(context) {
  const auth = requireAdmin(context.request, context.env);
  if (!auth.ok) return auth.response;
  if (!context.env.DB) return json({ error: "D1 binding DB is not configured" }, 503);
  if (!context.env.AI) return json({ error: "Workers AI binding AI is not configured" }, 503);

  const body = await readJson(context.request);
  const topic = String(body.topic || "").trim();
  if (!topic) return json({ error: "topic is required" }, 400);

  const candidates = Array.isArray(body.sources) ? body.sources : [];
  const verified = [];
  const seen = new Set();
  for (const candidate of candidates.slice(0, 10)) {
    const source = await retrieveSource(candidate?.url);
    if (!source || seen.has(source.url)) continue;
    seen.add(source.url);
    verified.push(source);
  }

  if (verified.length < 2) {
    return json({
      error: "At least two reachable sources on distinct trusted hosts are required.",
      verified_source_count: verified.length
    }, 422);
  }

  const evidenceBundle = verified.map((s, i) =>
    `SOURCE [${i + 1}]\nTITLE: ${s.title}\nHOST: ${s.source_host}\nURL: ${s.url}\nRETRIEVED TEXT: ${s.excerpt}`
  ).join("\n\n").slice(0, 60000);

  let draft;
  try {
    const generated = await context.env.AI.run(MODEL, {
      messages: [
        { role: "system", content: "Return valid JSON only. Do not invent evidence." },
        { role: "user", content: `Write an original, neutral editorial summary about: ${topic}. Use only the supplied source text. Do not reproduce source wording or copy article passages; paraphrase and attribute. Keep any direct quotation from one source under 25 words. Return JSON with title, subtitle, summary, content_html. Use <h2> headings and <p> paragraphs. Every factual paragraph MUST end with source markers such as [1] or [1][2], and every marker must refer to a supplied source. Do not include uncited factual paragraphs. No references outside the supplied sources.\n\n${evidenceBundle}` }
      ]
    });
    draft = parseJsonFromModel(generated);
  } catch {
    return json({ error: "AI article generation or JSON parsing failed; publication blocked." }, 502);
  }

  const contentHtml = safeArticleHtml(draft.content_html);
  const paragraphs = extractParagraphs(contentHtml);
  if (!draft.title || paragraphs.length < 2 || paragraphs.some(p => !p.source_numbers.length)) {
    return json({ error: "Draft failed structural claim citation checks; no article was saved." }, 422);
  }

  const usedNumbers = [...new Set(paragraphs.flatMap(p => p.source_numbers))];
  if (usedNumbers.some(n => !Number.isInteger(n) || n < 1 || n > verified.length)) {
    return json({ error: "Draft contains an invalid source marker; no article was saved." }, 422);
  }
  const usedHosts = new Set(usedNumbers.map(n => verified[n - 1].source_host));
  if (usedHosts.size < 2) {
    return json({ error: "Cited evidence comes from fewer than two distinct source hosts; publication blocked." }, 422);
  }

  const claimsPayload = paragraphs.map(p => ({
    paragraph_no: p.paragraph_no,
    claim: p.text,
    cited_sources: p.source_numbers.map(n => ({
      source_number: n,
      title: verified[n - 1].title,
      host: verified[n - 1].source_host,
      evidence: verified[n - 1].excerpt.slice(0, 5000)
    }))
  }));

  let assessment;
  try {
    const checked = await context.env.AI.run(MODEL, {
      messages: [
        { role: "system", content: "You are a strict evidence auditor. Return valid JSON only. Never infer support from source reputation." },
        { role: "user", content: `Audit every paragraph claim against ONLY its cited source excerpts. A claim is supported only when the excerpt directly entails the material factual statements. If partially supported, ambiguous, contradicted, or absent, mark supported=false. Return JSON: {"claims":[{"paragraph_no":1,"supported":true,"source_numbers":[1],"reason":"short explanation"}]}. Include exactly one result for every paragraph. Source numbers must be selected only from that paragraph's cited_sources.\n\n${JSON.stringify(claimsPayload)}` }
      ]
    });
    assessment = parseJsonFromModel(checked);
  } catch {
    return json({ error: "Independent claim-level evidence assessment failed; article was not saved." }, 502);
  }

  const checkedClaims = Array.isArray(assessment?.claims) ? assessment.claims : [];
  if (checkedClaims.length !== paragraphs.length) {
    return json({ error: "Evidence auditor returned an incomplete claim assessment; article was not saved." }, 422);
  }
  for (const p of paragraphs) {
    const result = checkedClaims.find(c => Number(c.paragraph_no) === p.paragraph_no);
    const mapped = Array.isArray(result?.source_numbers) ? result.source_numbers.map(Number) : [];
    if (result?.supported !== true || !mapped.length ||
        mapped.length !== p.source_numbers.length ||
        mapped.some(n => !p.source_numbers.includes(n)) ||
        p.source_numbers.some(n => !mapped.includes(n))) {
      return json({
        error: "At least one paragraph failed claim-to-source verification. Article remains unpublished.",
        blocked_paragraph: p.paragraph_no,
        reason: String(result?.reason || "No valid supporting source mapping.")
      }, 422);
    }
  }

  const articleId = uid();
  const slug = String(draft.title).toLowerCase().normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) + "-" + articleId.slice(0, 8);
  const now = new Date().toISOString();
  const sourceRows = verified.map(source => ({
    id: uid(), article_id: articleId, title: source.title, publisher: source.publisher,
    url: source.url, published_at: null, retrieved_at: source.retrieved_at,
    source_type: source.source_type, verified: 1, excerpt: source.excerpt,
    source_host: source.source_host
  }));

  await context.env.DB.prepare(
    `INSERT INTO articles
    (id,slug,title,subtitle,section,type,author,published_at,summary,image,content_html,
     more_info_json,source_gate,status,featured,issue,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    articleId, slug, String(draft.title), String(draft.subtitle || ""),
    String(body.section || "technology"), String(body.type || "feature"),
    "BHARAT FRONTIERS Editorial Desk", null, String(draft.summary || ""),
    String(body.image || ""), contentHtml, "[]", "verified", "draft", 0,
    body.issue || null, now, now
  ).run();

  for (const source of sourceRows) {
    await context.env.DB.prepare(
      `INSERT INTO sources
      (id,article_id,title,publisher,url,published_at,retrieved_at,source_type,verified,excerpt,source_host)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
      source.id, source.article_id, source.title, source.publisher, source.url,
      source.published_at, source.retrieved_at, source.source_type, source.verified,
      source.excerpt, source.source_host
    ).run();
  }

  for (const p of paragraphs) {
    const audit = checkedClaims.find(c => Number(c.paragraph_no) === p.paragraph_no);
    const auditedNumbers = audit.source_numbers.map(Number);
    for (const sourceNumber of auditedNumbers) {
      const source = sourceRows[sourceNumber - 1];
      await context.env.DB.prepare(
        `INSERT INTO article_evidence (id,article_id,paragraph_no,source_id,source_number,claim_excerpt)
         VALUES (?,?,?,?,?,?)`
      ).bind(uid(), articleId, p.paragraph_no, source.id, sourceNumber, source.excerpt.slice(0, 5000)).run();
    }
  }

  return json({
    ok: true,
    article: {
      id: articleId, slug, title: draft.title, summary: draft.summary || "",
      content_html: contentHtml, status: "draft", source_gate: "verified",
      sources: sourceRows.map(({ excerpt, ...s }) => s)
    },
    evidence_audit: {
      paragraphs_checked: paragraphs.length,
      paragraphs_supported: checkedClaims.length,
      distinct_source_hosts: usedHosts.size
    },
    note: "Saved as draft with source excerpts mapped to each audited paragraph. The scheduled publisher applies a separate publication gate."
  });
}
