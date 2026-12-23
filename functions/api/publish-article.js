import { json, readJson, requireAdmin } from "./_utils.js";

const TRUSTED_HOSTS = [
  "gov.in","nic.in","isro.gov.in","dst.gov.in","meity.gov.in","pib.gov.in",
  "niti.gov.in","education.gov.in","dos.gov.in","drdo.gov.in","csir.res.in",
  "iisc.ac.in","iit.ac.in","who.int","un.org","worldbank.org","oecd.org",
  "wto.org","nature.com","science.org","ieee.org","acm.org",
  "indianexpress.com","thehindu.com","business-standard.com","livemint.com","hindustantimes.com","indiatoday.in","news18.com",
  "reuters.com","apnews.com","bbc.com","bbc.co.uk","afp.com","ptinews.com","pti.in","npr.org","dw.com",
  "sciencedirect.com","cell.com","springer.com","link.springer.com","plos.org","bmj.com",
  "thelancet.com","nejm.org","jamanetwork.com","academic.oup.com","onlinelibrary.wiley.com",
  "tandfonline.com","frontiersin.org","mdpi.com","cambridge.org",
  "pmc.ncbi.nlm.nih.gov","pubmed.ncbi.nlm.nih.gov"
];

function hostOf(value) {
  try { return new URL(value).hostname.toLowerCase().replace(/^www\./, ""); }
  catch { return ""; }
}

function trustedHost(host) {
  return TRUSTED_HOSTS.some(domain => host === domain || host.endsWith("." + domain));
}

export async function onRequestOptions() {
  return json({ ok: true });
}

export async function onRequestPost(context) {
  const auth = requireAdmin(context.request, context.env);
  if (!auth.ok) return auth.response;
  if (!context.env.DB) return json({ error: "D1 binding DB is not configured" }, 503);

  const body = await readJson(context.request);
  const id = String(body.id || "").trim();
  if (!id) return json({ error: "article id required" }, 400);

  const article = await context.env.DB.prepare(
    `SELECT id,slug,content_html,source_gate,status,author
     FROM articles WHERE id=? LIMIT 1`
  ).bind(id).first();
  if (!article) return json({ error: "Article not found" }, 404);

  if (!["draft", "review", "approved"].includes(article.status)) {
    return json({ error: "Article is not in a publishable workflow state" }, 409);
  }
  if (article.source_gate === "publisher_eligible") {
    const paragraphs = [...String(article.content_html || "").matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((match, index) => ({
        paragraph_no: index + 1,
        html: match[1],
        markers: [...new Set([...match[1].matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])))]
      }))
      .filter(p => p.html.replace(/<[^>]+>/g, " ").trim());

    if (paragraphs.length < 2) {
      return json({ error: "Publication blocked: article has insufficient paragraph structure." }, 422);
    }

    const sources = await context.env.DB.prepare(
      `SELECT id,url,source_host,excerpt FROM sources
       WHERE article_id=? ORDER BY retrieved_at,id`
    ).bind(id).all();
    const sourceRows = sources.results || [];
    if (sourceRows.length < 1) {
      return json({ error: "Publication blocked: at least one eligible publisher source is required." }, 422);
    }

    for (const source of sourceRows) {
      let parsed;
      try { parsed = new URL(source.url); } catch {}
      const host = hostOf(source.url);
      if (!parsed || parsed.protocol !== "https:" || !host || !trustedHost(host) ||
          host !== String(source.source_host || "").toLowerCase() ||
          String(source.excerpt || "").trim().length < 500) {
        return json({ error: "Publication blocked: publisher source URL, host metadata or retrieved article text is invalid." }, 422);
      }
    }

    for (const paragraph of paragraphs) {
      if (!paragraph.markers.length ||
          paragraph.markers.some(number => !Number.isInteger(number) || number < 1 || number > sourceRows.length)) {
        return json({
          error: "Publication blocked: every factual paragraph must contain valid source markers.",
          paragraph: paragraph.paragraph_no
        }, 422);
      }
    }

    const now = new Date().toISOString();
    const result = await context.env.DB.prepare(
      `UPDATE articles
       SET status='published',published_at=?,updated_at=?
       WHERE id=? AND status IN ('draft','review','approved') AND source_gate='publisher_eligible'`
    ).bind(now, now, id).run();

    if (!result.meta?.changes) {
      return json({ error: "Article status changed during publication; retry." }, 409);
    }

    return json({
      ok: true,
      id,
      slug: article.slug,
      status: "published",
      published_at: now,
      publication_basis: "publisher_eligible",
      source_count: sourceRows.length,
      independent_claim_verification: "not_performed",
      editorial_review_required: true
    });
  }

  if (article.source_gate === "editorial_opinion") {
    const paragraphs = [...String(article.content_html || "").matchAll(/<p\\b[^>]*>([\\s\\S]*?)<\\/p>/gi)]
      .map(match => match[1].replace(/<[^>]+>/g, " ").trim())
      .filter(Boolean);
    const headings = [...String(article.content_html || "").matchAll(/<h2>([\\s\\S]*?)<\\/h2>/gi)];
    const finalHeading = String(headings.at(-1)?.[1] || "").replace(/<[^>]+>/g, " ").trim();
    if (paragraphs.length < 3 ||
        finalHeading !== "Author: Shravan Chandra Geerlapally's Perspective" ||
        article.author !== "Shravan Chandra Geerlapally") {
      return json({ error: "Publication blocked: original editorial failed author attribution or structure checks." }, 422);
    }
    const now = new Date().toISOString();
    const result = await context.env.DB.prepare(
      `UPDATE articles SET status='published',published_at=?,updated_at=?
       WHERE id=? AND status IN ('draft','review','approved') AND source_gate='editorial_opinion'`
    ).bind(now, now, id).run();
    if (!result.meta?.changes) {
      return json({ error: "Article status changed during publication; retry." }, 409);
    }
    return json({
      ok: true, id, slug: article.slug, status: "published",
      published_at: now, publication_basis: "original_editorial_opinion",
      source_count: 0, independent_fact_verification: "not_applicable_opinion",
      editorial_label: "Author: Shravan Chandra Geerlapally's Perspective"
    });
  }

  if (article.source_gate !== "verified") {
    return json({ error: "Publication blocked: source gate is neither verified, publisher-eligible, nor editorial-opinion." }, 422);
  }

  const paragraphs = [...String(article.content_html || "").matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((match, index) => ({
      paragraph_no: index + 1,
      html: match[1],
      markers: [...new Set([...match[1].matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])))]
    }))
    .filter(p => p.html.replace(/<[^>]+>/g, " ").trim());

  if (paragraphs.length < 2) {
    return json({ error: "Publication blocked: article has insufficient paragraph structure." }, 422);
  }

  const sources = await context.env.DB.prepare(
    `SELECT id,url,source_host,excerpt FROM sources
     WHERE article_id=? AND verified=1`
  ).bind(id).all();
  const sourceRows = sources.results || [];
  if (sourceRows.length < 2) {
    return json({ error: "Publication blocked: at least two verified source records are required." }, 422);
  }

  const sourceById = new Map();
  for (const source of sourceRows) {
    let protocol = "";
    try { protocol = new URL(source.url).protocol; } catch {}
    const host = hostOf(source.url);
    if (protocol !== "https:" || !host || !trustedHost(host) || host !== String(source.source_host || "").toLowerCase() || String(source.excerpt || "").trim().length < 500) {
      return json({ error: "Publication blocked: a verified source has an invalid URL, untrusted final host, or inconsistent host metadata." }, 422);
    }
    sourceById.set(source.id, { ...source, host });
  }

  const evidence = await context.env.DB.prepare(
    `SELECT e.paragraph_no,e.source_id,e.source_number,e.claim_excerpt
     FROM article_evidence e
     JOIN sources s ON s.id=e.source_id AND s.article_id=e.article_id AND s.verified=1
     WHERE e.article_id=?`
  ).bind(id).all();
  const evidenceRows = evidence.results || [];
  const mappedHosts = new Set();

  for (const paragraph of paragraphs) {
    if (!paragraph.markers.length) {
      return json({ error: "Publication blocked: an article paragraph has no source marker.", paragraph: paragraph.paragraph_no }, 422);
    }
    if (paragraph.markers.some(number => !Number.isInteger(number) || number < 1 || number > sourceRows.length)) {
      return json({ error: "Publication blocked: a paragraph contains an invalid source marker.", paragraph: paragraph.paragraph_no }, 422);
    }

    const mappings = evidenceRows.filter(row => Number(row.paragraph_no) === paragraph.paragraph_no);
    const exactMappings = new Map();
    for (const mapping of mappings) {
      const number = Number(mapping.source_number);
      if (exactMappings.has(number)) {
        return json({
          error: "Publication blocked: a citation marker has duplicate evidence mappings.",
          paragraph: paragraph.paragraph_no,
          source_number: number
        }, 422);
      }
      exactMappings.set(number, mapping);
    }
    if (exactMappings.size !== paragraph.markers.length ||
        paragraph.markers.some(number => {
          const mapping = exactMappings.get(number);
          const source = mapping && sourceById.get(mapping.source_id);
          return !source || String(mapping.claim_excerpt || "") !== String(source.excerpt || "").slice(0, 5000);
        })) {
      return json({
        error: "Publication blocked: every citation marker must map to the exact stored source excerpt used during claim assessment.",
        paragraph: paragraph.paragraph_no
      }, 422);
    }
    for (const mapping of exactMappings.values()) mappedHosts.add(sourceById.get(mapping.source_id).host);
  }

  if (mappedHosts.size < 2) {
    return json({
      error: "Publication blocked: cited evidence mappings do not use at least two distinct trusted source hosts."
    }, 422);
  }

  const now = new Date().toISOString();
  const result = await context.env.DB.prepare(
    `UPDATE articles
     SET status='published',published_at=?,updated_at=?
     WHERE id=? AND status IN ('draft','review','approved') AND source_gate='verified'`
  ).bind(now, now, id).run();

  if (!result.meta?.changes) {
    return json({ error: "Article status changed during publication; retry after review." }, 409);
  }

  return json({
    ok: true,
    id,
    slug: article.slug,
    status: "published",
    published_at: now,
    verified_paragraphs: paragraphs.length,
    distinct_cited_hosts: mappedHosts.size
  });
}
