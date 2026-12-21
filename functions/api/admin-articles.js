import { json, requireAdmin } from "./_utils.js";

export async function onRequestGet(context) {
  const auth = requireAdmin(context.request, context.env);
  if (!auth.ok) return auth.response;
  if (!context.env.DB) return json({ error: "D1 database binding DB is not configured." }, 503);

  const slug = String(new URL(context.request.url).searchParams.get("slug") || "").trim();
  if (slug) {
    const article = await context.env.DB.prepare("SELECT * FROM articles WHERE slug=? LIMIT 1").bind(slug).first();
    if (!article) return json({ error: "Article not found" }, 404);
    const sources = await context.env.DB.prepare("SELECT title,publisher,url,published_at,retrieved_at,source_type,verified FROM sources WHERE article_id=? ORDER BY retrieved_at").bind(article.id).all();
    return json({ ok: true, article, sources: sources.results || [] });
  }
  const requested = String(new URL(context.request.url).searchParams.get("status") || "").trim();
  const allowed = ["draft", "review", "approved", "published", "archived"];
  if (requested && !allowed.includes(requested)) {
    return json({ error: "Invalid article status filter." }, 400);
  }

  const query = requested
    ? `SELECT id,slug,title,summary,section,type,status,source_gate,published_at,updated_at
       FROM articles WHERE status=? ORDER BY updated_at DESC LIMIT 250`
    : `SELECT id,slug,title,summary,section,type,status,source_gate,published_at,updated_at
       FROM articles ORDER BY updated_at DESC LIMIT 250`;
  const rows = requested
    ? await context.env.DB.prepare(query).bind(requested).all()
    : await context.env.DB.prepare(query).all();

  return json({ ok: true, articles: rows.results || [] });
}
