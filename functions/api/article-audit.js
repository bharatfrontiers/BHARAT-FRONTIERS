import { json, requireAdmin } from "./_utils.js";

export async function onRequestGet(context) {
  const auth = requireAdmin(context.request, context.env);
  if (!auth.ok) return auth.response;
  if (!context.env.DB) return json({ error: "D1 database binding DB is not configured." }, 503);

  const slug = String(new URL(context.request.url).searchParams.get("slug") || "").trim();
  if (!slug) return json({ error: "slug is required" }, 400);

  const rows = await context.env.DB.prepare(
    `SELECT id,article_id,slug,action,before_json,after_json,created_at
     FROM article_audit_log WHERE slug=? ORDER BY created_at DESC LIMIT 100`
  ).bind(slug).all();

  return json({
    ok: true,
    events: (rows.results || []).map(row => {
      let before = {};
      let after = {};
      try { before = JSON.parse(row.before_json || "{}"); } catch {}
      try { after = JSON.parse(row.after_json || "{}"); } catch {}
      return { ...row, before, after };
    })
  });
}
