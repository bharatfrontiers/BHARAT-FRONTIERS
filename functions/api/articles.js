import { json } from "./_utils.js";

export async function onRequestGet(context){
  if(!context.env.DB) return json({error:"D1 binding DB is not configured"},503);
  const u=new URL(context.request.url);
  const slug=u.searchParams.get("slug");

  if(slug){
    const article=await context.env.DB.prepare(
      `SELECT * FROM articles WHERE slug=? AND status='published' AND source_gate IN ('verified','publisher_eligible','editorial_opinion')`
    ).bind(slug).first();
    if(!article) return json({error:"Article not found or publication eligibility requirements are incomplete"},404);

    const src=await context.env.DB.prepare(
      `SELECT title,publisher,url,published_at,retrieved_at,source_type,verified
       FROM sources WHERE article_id=? ORDER BY retrieved_at`
    ).bind(article.id).all();

    const related=await context.env.DB.prepare(
      `SELECT id,slug,title,section,type,summary,published_at
       FROM articles
       WHERE status='published' AND source_gate IN ('verified','publisher_eligible','editorial_opinion') AND section=? AND id<>?
       ORDER BY published_at DESC LIMIT 6`
    ).bind(article.section,article.id).all();

    let moreInfo=[];
    try{moreInfo=JSON.parse(article.more_info_json||"[]")}catch{}
    return json({article:{...article,more_info:moreInfo,sources:src.results||[]},related:related.results||[]});
  }

  const rows=await context.env.DB.prepare(
    `SELECT a.id,a.slug,a.title,a.section,a.type,a.author,a.published_at,a.summary,
            a.image,a.status,a.featured,a.issue,a.source_gate,
            (SELECT COUNT(*) FROM sources s WHERE s.article_id=a.id) AS source_count
     FROM articles a
     WHERE a.status='published' AND a.source_gate IN ('verified','publisher_eligible','editorial_opinion')
     ORDER BY a.published_at DESC LIMIT 100`
  ).all();

  return json({articles:rows.results||[]});
}
