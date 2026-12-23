import { json, readJson, requireAdmin, htmlEscape } from "./_utils.js";

export async function onRequestPost(context) {
  const auth = requireAdmin(context.request, context.env);
  if (!auth.ok) return auth.response;
  if (!context.env.DB) return json({ error: "D1 binding DB is not configured" }, 503);

  const body = await readJson(context.request);
  const nowDate = new Date();
  const monthParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit"
  }).formatToParts(nowDate);
  const currentIstMonth = `${monthParts.find(p => p.type === "year")?.value}-${monthParts.find(p => p.type === "month")?.value}`;
  const month = String(body.month || currentIstMonth);
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return json({ error: "month must use YYYY-MM format" }, 400);
  }

  const rows = await context.env.DB.prepare(
    `SELECT a.id,a.slug,a.title,a.section,a.type,a.summary,a.published_at,a.source_gate,
            COUNT(s.id) AS source_count
     FROM articles a
     LEFT JOIN sources s ON s.article_id=a.id
     WHERE a.status='published' AND a.source_gate IN ('verified','publisher_eligible')
       AND substr(a.published_at,1,7)=?
     GROUP BY a.id
     ORDER BY a.published_at DESC,a.created_at DESC`
  ).bind(month).all();
  const articles = rows.results || [];

  if (!articles.length) {
    return json({
      ok: true,
      skipped: true,
      month,
      reason: "No eligible published articles exist for this month; no empty issue was created."
    });
  }

  const now = new Date().toISOString();
  const issueId = month;
  const monthLabel = new Date(month + "-01T12:00:00Z").toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  });
  const title = "BHARAT FRONTIERS — " + monthLabel;
  const sourceCount = articles.reduce((sum, article) => sum + Number(article.source_count || 0), 0);
  const issueGate = articles.some(article => article.source_gate === "publisher_eligible") ? "publisher_eligible" : "verified";
  const contentHtml = [
    "<h2>Monthly editorial overview</h2>",
    "<p>This issue compiles articles published during " + htmlEscape(monthLabel) + (issueGate === "publisher_eligible" ? ". Publisher-eligible stories have not undergone independent claim-level fact verification and require editorial review." : ". Articles in this issue passed the existing source-verification workflow.") + "</p>",
    "<h2>Stories in this issue</h2>",
    ...articles.map(article =>
      "<article><h3>" + htmlEscape(article.title) + "</h3>" +
      "<p><strong>" + htmlEscape(article.section || "Knowledge") + "</strong> — " +
      htmlEscape(article.summary || "") + "</p></article>"
    )
  ].join("\n");

  const statements = [
    context.env.DB.prepare(
      `UPDATE issues SET status='archived',updated_at=?
       WHERE status='current' AND id<>?`
    ).bind(now, issueId),
    context.env.DB.prepare(
      `INSERT INTO issues
       (id,title,month_label,status,cover_image,pdf_url,created_at,updated_at,content_html,source_count,source_gate)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         title=excluded.title,month_label=excluded.month_label,status='current',
         updated_at=excluded.updated_at,content_html=excluded.content_html,
         source_count=excluded.source_count,source_gate=excluded.source_gate`
    ).bind(
      issueId,title,monthLabel,"current","./Digital-Edition/Digital-Edition.png",
      "",now,now,contentHtml,sourceCount,issueGate
    ),
    context.env.DB.prepare("DELETE FROM issue_articles WHERE issue_id=?").bind(issueId)
  ];

  for (const [index, article] of articles.entries()) {
    statements.push(
      context.env.DB.prepare(
        "INSERT INTO issue_articles(issue_id,article_id,sort_order) VALUES(?,?,?)"
      ).bind(issueId, article.id, index + 1)
    );
    statements.push(
      context.env.DB.prepare("UPDATE articles SET issue=?,updated_at=? WHERE id=?")
        .bind(issueId, now, article.id)
    );
  }

  await context.env.DB.batch(statements);

  return json({
    ok: true,
    issue: {
      id: issueId,
      title,
      month_label: monthLabel,
      status: "current",
      article_count: articles.length,
      source_count: sourceCount
    },
    note: "The web e-paper is assembled from published article records, including publisher-eligible stories awaiting editorial review. PDF export remains available through the edition page's Print / Save as PDF control."
  });
}
