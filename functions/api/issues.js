import { json } from "./_utils.js";

export async function onRequestGet(context) {
  if (!context.env.DB) return json({ error: "D1 binding DB is not configured" }, 503);

  const id = new URL(context.request.url).searchParams.get("id");
  if (id) {
    const issue = await context.env.DB.prepare(
      "SELECT * FROM issues WHERE id=? AND status IN ('current','archived')"
    ).bind(id).first();
    if (!issue) return json({ error: "Issue not found" }, 404);

    const rows = await context.env.DB.prepare(
      `SELECT a.* FROM articles a
       JOIN issue_articles ia ON ia.article_id=a.id
       WHERE ia.issue_id=? AND a.status='published' AND a.source_gate IN ('verified','publisher_eligible','editorial_opinion')
       ORDER BY ia.sort_order`
    ).bind(id).all();

    return json({ issue, articles: rows.results || [] });
  }

  const rows = await context.env.DB.prepare(
    "SELECT * FROM issues WHERE status IN ('current','archived') ORDER BY id DESC"
  ).all();

  return json({ issues: rows.results || [] });
}
