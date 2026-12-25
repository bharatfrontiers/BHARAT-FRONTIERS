import { json } from "./_utils.js";

const EDITORIAL_TITLE_OVERRIDES = {
  "the-enduring-challenges-of-business-and-industry-24c0e0f9": "The Enduring Challenges of Business and Industry",
  "the-enduring-challenges-of-policy-making-5a3087dc": "Policy Design in India: From Ambitious Goals to Effective Implementation",
  "the-enduring-challenges-of-the-world-a-research-informed-perspective-276e127c": "Global Challenges: Climate, Technology and Economic Resilience",
  "the-enduring-challenges-in-health-and-biomedical-research-c5591cec": "Health Research: Turning Scientific Discovery into Better Care",
  "the-enduring-challenges-of-society-b4aef5cb": "Society in Transition: Education, Work and Inclusive Development"
};

function applyEditorialCorrections(article){
  if(!article) return article;
  const title=EDITORIAL_TITLE_OVERRIDES[article.slug];
  return {
    ...article,
    ...(title ? {title} : {}),
    ...(typeof article.subtitle === "string"
      ? {subtitle: article.subtitle.replace(/^\s*,\s*/, "").trim()}
      : {})
  };
}

export async function onRequestGet(context){
  if(!context.env.DB) return json({error:"D1 binding DB is not configured"},503);
  const u=new URL(context.request.url);
  const slug=u.searchParams.get("slug");

  if(slug){
    const article=await context.env.DB.prepare(
      `SELECT * FROM articles WHERE slug=? AND status IN ('published','archived') AND source_gate IN ('verified','publisher_eligible','editorial_opinion')`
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
    return json({article:{...applyEditorialCorrections(article),more_info:moreInfo,sources:src.results||[]},related:(related.results||[]).map(applyEditorialCorrections)});
  }

  const requestedStatus=u.searchParams.get("status")==="archived"?"archived":"published";
  const requestedLimit=Number(u.searchParams.get("limit")||100);
  const requestedOffset=Number(u.searchParams.get("offset")||0);
  const limit=Number.isFinite(requestedLimit)?Math.min(500,Math.max(1,Math.floor(requestedLimit))):100;
  const offset=Number.isFinite(requestedOffset)?Math.max(0,Math.floor(requestedOffset)):0;
  const [rows,totalRow]=await Promise.all([
    context.env.DB.prepare(
      `SELECT a.id,a.slug,a.title,a.section,a.type,a.author,a.published_at,a.summary,
              a.image,a.status,a.featured,a.issue,a.source_gate,
              (SELECT COUNT(*) FROM sources s WHERE s.article_id=a.id) AS source_count
       FROM articles a
       WHERE a.status=? AND a.source_gate IN ('verified','publisher_eligible','editorial_opinion')
       ORDER BY a.published_at DESC,a.created_at DESC
       LIMIT ? OFFSET ?`
    ).bind(requestedStatus,limit,offset).all(),
    context.env.DB.prepare(
      `SELECT COUNT(*) AS total FROM articles
       WHERE status=? AND source_gate IN ('verified','publisher_eligible','editorial_opinion')`
    ).bind(requestedStatus).first()
  ]);

  const articles=(rows.results||[]).map(applyEditorialCorrections);
  const total=Number(totalRow?.total||0);
  return json({articles,total,limit,offset,has_more:offset+articles.length<total});
}
