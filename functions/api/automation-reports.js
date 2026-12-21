import { json, requireAdmin } from "./_utils.js";

export async function onRequestGet(context) {
  const auth = requireAdmin(context.request, context.env);
  if (!auth.ok) return auth.response;
  if (!context.env.DB) return json({ error: "D1 binding DB is not configured" }, 503);

  const limit = Math.min(30, Math.max(1, Number(new URL(context.request.url).searchParams.get("limit") || 7)));
  const rows = await context.env.DB.prepare(
    `SELECT id,generated_at,period_start,period_end,summary_json
     FROM editorial_reports
     ORDER BY generated_at DESC LIMIT ?`
  ).bind(limit).all();

  return json({
    ok: true,
    reports: (rows.results || []).map(row => {
      let summary = {};
      try { summary = JSON.parse(row.summary_json || "{}"); } catch {}
      return { ...row, summary };
    })
  });
}
