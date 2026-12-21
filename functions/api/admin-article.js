import { json, readJson, requireAdmin, cleanText } from "./_utils.js";

const uid = () => crypto.randomUUID();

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
  const titleChanged = title !== String(article.title || "");
  const summaryChanged = summary !== String(article.summary || "");
  const materialChanged = contentChanged || titleChanged || summaryChanged;
  const requestedStatus = cleanText(body.status ?? article.status);

  if (!["draft", "review", "approved", "archived"].includes(requestedStatus)) {
    return json({
      error: "Invalid status. Publishing must use /api/publish-article so the evidence gate cannot be bypassed."
    }, 400);
  }

  const now = new Date().toISOString();
  const nextStatus = requestedStatus === "archived"
    ? "archived"
    : (materialChanged && article.status === "published" ? "draft" : requestedStatus);
  const nextGate = materialChanged ? "blocked" : article.source_gate;
  const before = {
    title: article.title,
    summary: article.summary,
    content_html: article.content_html,
    status: article.status,
    source_gate: article.source_gate,
    published_at: article.published_at
  };
  const after = {
    title,
    summary,
    content_html: content,
    status: nextStatus,
    source_gate: nextGate,
    published_at: nextStatus === "published" ? article.published_at : null
  };
  const action = requestedStatus === "archived" && article.status === "published"
    ? "emergency_unpublish"
    : (materialChanged ? "content_or_metadata_edit" : "status_change");

  const statements = [
    context.env.DB.prepare(
      `UPDATE articles
       SET title=?,summary=?,content_html=?,status=?,source_gate=?,published_at=?,
           updated_at=?
       WHERE id=?`
    ).bind(
      title,summary,content,nextStatus,nextGate,
      nextStatus === "published" ? article.published_at : null,
      now,article.id
    ),
    context.env.DB.prepare(
      `INSERT INTO article_audit_log
       (id,article_id,slug,action,before_json,after_json,created_at)
       VALUES(?,?,?,?,?,?,?)`
    ).bind(uid(),article.id,slug,action,JSON.stringify(before),JSON.stringify(after),now)
  ];

  if (materialChanged) {
    statements.push(
      context.env.DB.prepare(
        "DELETE FROM article_evidence WHERE article_id=?"
      ).bind(article.id)
    );
  }

  await context.env.DB.batch(statements);

  return json({
    ok: true,
    slug,
    action,
    status: nextStatus,
    source_gate: nextGate,
    material_changed: materialChanged,
    evidence_mappings_cleared: materialChanged,
    updated_at: now,
    note: materialChanged
      ? "Material content or metadata changed. The evidence gate is blocked and all prior mappings were cleared; a fresh evidence audit is required before republication."
      : (action === "emergency_unpublish"
        ? "Article archived and unpublished. The action was recorded in the audit log."
        : "Article status updated and recorded in the audit log.")
  });
}
