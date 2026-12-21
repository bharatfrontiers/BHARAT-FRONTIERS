import { json, readJson, requireAdmin, cleanText } from "./_utils.js";

export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return json({ ok: true });
  const auth = requireAdmin(context.request, context.env);
  if (!auth.ok) return auth.response;
  if (!context.env.DB) return json({ error: "D1 database binding DB is not configured." }, 503);

  const body = await readJson(context.request);
  const slug = cleanText(body.slug || "");
  if (!slug) return json({ error: "slug is required" }, 400);

  const article = await context.env.DB.prepare(
    "SELECT * FROM articles WHERE slug=? LIMIT 1"
  ).bind(slug).first();
  if (!article) return json({ error: "Article not found" }, 404);

  const title = cleanText(body.title ?? article.title);
  const summary = cleanText(body.summary ?? article.summary);
  const content = String(body.content_html ?? article.content_html);
  const contentChanged = content !== String(article.content_html || "");
  const requestedStatus = cleanText(body.status ?? article.status);

  if (!["draft", "review", "approved", "archived"].includes(requestedStatus)) {
    return json({
      error: "Invalid status. Publishing must use /api/publish-article so the evidence gate cannot be bypassed."
    }, 400);
  }

  const now = new Date().toISOString();
  const nextStatus = contentChanged && article.status === "published"
    ? "draft"
    : requestedStatus;
  const nextGate = contentChanged ? "blocked" : article.source_gate;

  await context.env.DB.prepare(
    `UPDATE articles
     SET title=?,summary=?,content_html=?,status=?,source_gate=?,published_at=?,
         updated_at=?
     WHERE id=?`
  ).bind(
    title,
    summary,
    content,
    nextStatus,
    nextGate,
    nextStatus === "published" ? article.published_at : null,
    now,
    article.id
  ).run();

  if (contentChanged) {
    await context.env.DB.prepare(
      "DELETE FROM article_evidence WHERE article_id=?"
    ).bind(article.id).run();
  }

  return json({
    ok: true,
    slug,
    status: nextStatus,
    source_gate: nextGate,
    content_changed: contentChanged,
    evidence_mappings_cleared: contentChanged,
    updated_at: now,
    note: contentChanged
      ? "Content changed. Article is unpublished and its evidence gate is blocked until a fresh evidence audit is completed."
      : "Article metadata updated."
  });
}
