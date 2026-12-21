import { json, readJson, requireAdmin } from "./_utils.js";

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
    `SELECT id,slug,content_html,source_gate,status
     FROM articles WHERE id=? LIMIT 1`
  ).bind(id).first();
  if (!article) return json({ error: "Article not found" }, 404);

  if (!["draft", "review", "approved"].includes(article.status)) {
    return json({ error: "Article is not in a publishable workflow state" }, 409);
  }

  if (article.source_gate !== "verified") {
    return json({ error: "Publication blocked: source gate is not verified." }, 422);
  }

  const paragraphs = [...String(article.content_html || "").matchAll(/<p\\b[^>]*>([\\s\\S]*?)<\\/p>/gi)]
    .map((m, i) => ({ paragraph_no: i + 1, html: m[1] }))
    .filter(p => p.html.replace(/<[^>]+>/g, " ").trim());

  if (paragraphs.length < 2) {
    return json({ error: "Publication blocked: article has insufficient paragraph structure." }, 422);
  }

  const sources = await context.env.DB.prepare(
    `SELECT id,source_host,url FROM sources
     WHERE article_id=? AND verified=1`
  ).bind(id).all();
  const sourceRows = sources.results || [];
  const sourceIds = new Set(sourceRows.map(s => s.id));
  const distinctHosts = new Set(sourceRows.map(s => s.source_host).filter(Boolean));

  if (sourceRows.length < 2 || distinctHosts.size < 2) {
    return json({ error: "Publication blocked: at least two verified source records on distinct hosts are required." }, 422);
  }

  const evidence = await context.env.DB.prepare(
    `SELECT paragraph_no,source_id,claim_excerpt
     FROM article_evidence WHERE article_id=?`
  ).bind(id).all();
  const evidenceRows = evidence.results || [];

  for (const paragraph of paragraphs) {
    const markers = [...paragraph.html.matchAll(/\\[(\\d+)\\]/g)].map(m => Number(m[1]));
    if (!markers.length) {
      return json({ error: "Publication blocked: an article paragraph has no source marker.", paragraph: paragraph.paragraph_no }, 422);
    }
    const mappings = evidenceRows.filter(e => Number(e.paragraph_no) === paragraph.paragraph_no);
    if (!mappings.length || mappings.some(e => !sourceIds.has(e.source_id) || !String(e.claim_excerpt || "").trim())) {
      return json({ error: "Publication blocked: paragraph-level evidence mapping is missing or invalid.", paragraph: paragraph.paragraph_no }, 422);
    }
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

  return json({ ok: true, id, slug: article.slug, status: "published", published_at: now });
}
