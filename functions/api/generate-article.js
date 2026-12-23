import {
  json,
  readJson,
  safeUrl,
  requireAdmin,
  parseJsonFromModel
} from "./_utils.js";
import { fetchTrustedHtml } from "./_source-fetch.js";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const TRUSTED = [
  "gov.in", "nic.in", "isro.gov.in", "dst.gov.in", "meity.gov.in",
  "pib.gov.in", "niti.gov.in", "education.gov.in", "dos.gov.in",
  "drdo.gov.in", "csir.res.in", "iisc.ac.in", "iit.ac.in",
  "who.int", "un.org", "worldbank.org", "oecd.org", "wto.org",
  "nature.com", "science.org", "ieee.org", "acm.org",
  "indianexpress.com","thehindu.com","business-standard.com","livemint.com","hindustantimes.com","indiatoday.in","news18.com",
  "reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "afp.com", "ptinews.com", "pti.in", "npr.org", "dw.com",
  "sciencedirect.com", "cell.com", "springer.com", "link.springer.com", "plos.org", "bmj.com",
  "thelancet.com", "nejm.org", "jamanetwork.com", "academic.oup.com", "onlinelibrary.wiley.com",
  "tandfonline.com", "frontiersin.org", "mdpi.com", "cambridge.org",
  "pmc.ncbi.nlm.nih.gov", "pubmed.ncbi.nlm.nih.gov"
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

function sourcePublishedAt(html) {
  const patterns = [
    /<meta[^>]+(?:property|name)=["']article:published_time["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+(?:property|name)=["']datePublished["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+(?:property|name)=["']date["'][^>]+content=["']([^"']+)["']/i,
    /<time[^>]+datetime=["']([^"']+)["']/i
  ];
  for (const pattern of patterns) {
    const value = html.match(pattern)?.[1];
    if (value && Number.isFinite(Date.parse(value))) return new Date(value).toISOString();
  }
  return null;
}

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
  const title = html.match(/<meta[^>]+name=["']citation_title["'][^>]+content=["']([^"']+)["']/i)?.[1]
    || (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || finalUrl)
      .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const excerpt = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ").trim().slice(0, 14000);
  if (excerpt.length < 500) return null;
  const journal = html.match(/<meta[^>]+name=["']citation_journal_title["'][^>]+content=["']([^"']+)["']/i)?.[1]
    || html.match(/<meta[^>]+name=["']citation_publisher["'][^>]+content=["']([^"']+)["']/i)?.[1]
    || "";
  const isResearchRecord = /^(pmc\.ncbi\.nlm\.nih\.gov|pubmed\.ncbi\.nlm\.nih\.gov)$/.test(sourceHost);
  return {
    title,
    url: finalUrl,
    publisher: textOnly(journal) || sourceHost,
    source_host: sourceHost,
    source_type: isResearchRecord ? "research-publication" : "publisher-eligible",
    published_at: sourcePublishedAt(html),
    excerpt,
    retrieved_at: new Date().toISOString(),
    verified: 0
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
  const eligibleSources = [];
  const seen = new Set();
  for (const candidate of candidates.slice(0, 10)) {
    const source = await retrieveSource(candidate?.url);
    if (!source || seen.has(source.url)) continue;
    seen.add(source.url);
    eligibleSources.push(source);
  }

  const isOriginalPerspective = body.editorial_mode === "original_perspective";
  if (eligibleSources.length < 1 && !isOriginalPerspective) {
    return json({
      error: "No reachable article URLs from approved publisher domains were supplied.",
      eligible_source_count: 0
    }, 422);
  }

  const evidenceBundle = eligibleSources.length
    ? eligibleSources.map((s, i) =>
        `SOURCE [${i + 1}]\nTITLE: ${s.title}\nHOST: ${s.source_host}\nURL: ${s.url}\nRETRIEVED TEXT: ${s.excerpt}`
      ).join("\n\n").slice(0, 60000)
    : "No current sources were discovered. Write an explicitly labelled opinion/perspective piece using durable general knowledge only; do not assert recent events, new findings, precise statistics, dates, or unsupported factual claims.";

  let generated;
  try {
    generated = await context.env.AI.run(MODEL, {
      messages: [
        { role: "system", content: "Return valid JSON only. Do not invent evidence." },
        { role: "user", content: `${isOriginalPerspective
          ? `Write an original, category-specific opinion article about: ${topic}. No current sources were found, so do NOT present this as news or claim a recent development. Use durable, widely established general knowledge only. Focus on analysis, trade-offs, practical implications, unanswered questions and plausible future directions. Do not invent statistics, dates, named events, quotations, research findings or citations. Clearly distinguish general background from the author's analysis. Avoid specific factual claims that would require current verification. End with the exact final heading <h2>Author: Shravan Chandra Geerlapally's Perspective</h2>, followed by a short paragraph explicitly labelled as the author's perspective.`
          : body.editorial_mode === "original_scientific_story"
            ? `Write an original research-informed scientific editorial about: ${topic}. This is NOT breaking news and must not imply a new experiment or a result produced by Bharat Frontiers. Use only the supplied peer-reviewed/open-access research text. Distinguish established findings from interpretation, limitations, unresolved questions and proposed future directions. Explain why the evidence matters in plain language without overstating clinical, commercial or policy readiness. Do not invent statistics, sample sizes, dates, quotations, findings or references. End the article with the exact heading <h2>Author's Perspective - Shravanchandra G</h2>. This must be the final section heading, and its text must clearly label interpretation as perspective, not established evidence.`
            : `Write an original, neutral editorial summary about: ${topic}. Use only the supplied source text. Do not reproduce source wording or copy article passages; paraphrase and attribute. Keep any direct quotation from one source under 25 words.`} Return JSON with title, subtitle, summary, content_html. Use <h2> headings and <p> paragraphs. ${isOriginalPerspective ? "Do not add source markers or a references list." : "Every factual paragraph MUST end with source markers such as [1] or [1][2], and every marker must refer to a supplied source. Do not include uncited factual paragraphs. No references outside the supplied sources."}\\n\\n${evidenceBundle}` }
      ],
      max_tokens: 4096,
      temperature: 0.2,
      response_format: {
        type: "json_schema",
        json_schema: {
          type: "object",
          properties: {
            title: { type: "string" },
            subtitle: { type: "string" },
            summary: { type: "string" },
            content_html: { type: "string" }
          },
          required: ["title", "subtitle", "summary", "content_html"],
          additionalProperties: false
        }
      }
    });
  } catch (error) {
    return json({
      error: "Workers AI inference failed; publication blocked.",
      diagnostic: {
        stage: "ai_inference",
        error_name: String(error?.name || "Error").slice(0, 80),
        error_message: String(error?.message || "No error message returned").replace(/[\\r\\n\\t]+/g, " ").slice(0, 400),
        error_code: error?.code == null ? null : String(error.code).slice(0, 80),
        http_status: Number.isFinite(Number(error?.status)) ? Number(error.status) : null
      }
    }, 502);
  }

  let draft;
  try {
    draft = parseJsonFromModel(generated);
  } catch (error) {
    const raw = typeof generated === "string"
      ? generated
      : generated?.response || generated?.result || generated?.text || "";
    return json({
      error: "Workers AI returned output that could not be parsed as the required JSON; publication blocked.",
      diagnostic: {
        stage: "model_output_parse",
        error_name: String(error?.name || "ParseError").slice(0, 80),
        error_message: String(error?.message || "Unknown parsing error").replace(/[\\r\\n\\t]+/g, " ").slice(0, 300),
        response_type: typeof generated,
        response_keys: generated && typeof generated === "object" ? Object.keys(generated).slice(0, 20) : [],
        response_length: typeof raw === "string" ? raw.length : null,
        response_preview: typeof raw === "string" ? raw.slice(0, 500) : null,
        response_tail: typeof raw === "string" ? raw.slice(-250) : null,
        starts_with_code_fence: typeof raw === "string" ? /^\\s*```/.test(raw) : null
      }
    }, 502);
  }

  let contentHtml = safeArticleHtml(draft.content_html);
  if (body.editorial_mode === "original_scientific_story") {
    contentHtml = contentHtml.replace(
      /<h2>\s*Author['’]s Perspective(?:\s*-\s*Shravanchandra G)?\s*<\/h2>/i,
      "<h2>Author's Perspective - Shravanchandra G</h2>"
    );
    const headings = [...contentHtml.matchAll(/<h2>([\s\S]*?)<\/h2>/gi)];
    const finalHeading = textOnly(headings.at(-1)?.[1] || "");
    if (finalHeading !== "Author's Perspective - Shravanchandra G") {
      return json({ error: "Research editorial rejected: the required final Author's Perspective heading is missing." }, 422);
    }
  }
  const paragraphs = extractParagraphs(contentHtml);
  if (isOriginalPerspective) {
    const headings = [...contentHtml.matchAll(/<h2>([\s\S]*?)<\/h2>/gi)];
    const finalHeading = textOnly(headings.at(-1)?.[1] || "");
    if (!draft.title || paragraphs.length < 3 ||
        finalHeading !== "Author: Shravan Chandra Geerlapally's Perspective" ||
        paragraphs.some(p => p.source_numbers.length)) {
      return json({ error: "Original editorial rejected: it must contain at least three paragraphs, no fabricated source markers, and the exact final author-perspective heading." }, 422);
    }
  } else {
    if (!draft.title || paragraphs.length < 2 || paragraphs.some(p => !p.source_numbers.length)) {
      return json({ error: "Draft failed structural claim citation checks; no article was saved." }, 422);
    }

    const usedNumbers = [...new Set(paragraphs.flatMap(p => p.source_numbers))];
    if (usedNumbers.some(n => !Number.isInteger(n) || n < 1 || n > eligibleSources.length)) {
      return json({ error: "Draft contains an invalid source marker; no article was saved." }, 422);
    }
  }
  const articleId = uid();
  const slug = String(draft.title).toLowerCase().normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) + "-" + articleId.slice(0, 8);
  const now = new Date().toISOString();
  const sourceRows = eligibleSources.map(source => ({
    id: uid(), article_id: articleId, title: source.title, publisher: source.publisher,
    url: source.url, published_at: source.published_at || null, retrieved_at: source.retrieved_at,
    source_type: source.source_type, verified: 0, excerpt: source.excerpt,
    source_host: source.source_host
  }));

  await context.env.DB.prepare(
    `INSERT INTO articles
    (id,slug,title,subtitle,section,type,author,published_at,summary,image,content_html,
     more_info_json,source_gate,status,featured,issue,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    articleId, slug, String(draft.title), String(body.editorial_mode === "original_scientific_story"
      ? `Research-informed scientific editorial. ${draft.subtitle || ""}`.trim()
      : draft.subtitle || ""),
    String(body.section || "technology"), String(body.type || "feature"),
    isOriginalPerspective ? "Shravan Chandra Geerlapally" : "BHARAT FRONTIERS Editorial Desk",
    null, String(draft.summary || ""),
    String(body.image || ""), contentHtml, "[]",
    isOriginalPerspective ? "editorial_opinion" : "publisher_eligible", "draft", 0,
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

  return json({
    ok: true,
    article: {
      id: articleId, slug, title: draft.title, summary: draft.summary || "",
      content_html: contentHtml, status: "draft",
      source_gate: isOriginalPerspective ? "editorial_opinion" : "publisher_eligible",
      sources: sourceRows.map(({ excerpt, ...s }) => s)
    },
    evidence_audit: {
      status: "not_run",
      paragraphs_with_source_markers: paragraphs.length,
      reason: "Independent claim-level verification is bypassed by editorial policy; post-publication human review is required."
    },
    note: "Saved for immediate automatic publication under the publisher-eligible pathway. Source retrieval and attribution are retained; claims have not been independently fact-checked."
  });
}
