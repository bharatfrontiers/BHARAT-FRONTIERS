import { json, readJson, safeUrl, requireAdmin } from "./_utils.js";
import { fetchTrustedHtml } from "./_source-fetch.js";

const TRUSTED = [
  { domain: "gov.in", type: "government" },
  { domain: "nic.in", type: "government" },
  { domain: "isro.gov.in", type: "primary" },
  { domain: "dst.gov.in", type: "government" },
  { domain: "meity.gov.in", type: "government" },
  { domain: "pib.gov.in", type: "government" },
  { domain: "niti.gov.in", type: "government" },
  { domain: "education.gov.in", type: "government" },
  { domain: "aicte-india.org", type: "government" },
  { domain: "dos.gov.in", type: "government" },
  { domain: "drdo.gov.in", type: "primary" },
  { domain: "csir.res.in", type: "research" },
  { domain: "iisc.ac.in", type: "research" },
  { domain: "iit.ac.in", type: "research" },
  { domain: "who.int", type: "international" },
  { domain: "un.org", type: "international" },
  { domain: "worldbank.org", type: "international" },
  { domain: "oecd.org", type: "international" },
  { domain: "wto.org", type: "international" },
  { domain: "nature.com", type: "research" },
  { domain: "science.org", type: "research" },
  { domain: "ieee.org", type: "research" },
  { domain: "acm.org", type: "research" },
  { domain: "reuters.com", type: "news-agency" },
  { domain: "apnews.com", type: "news-agency" },
  { domain: "bbc.com", type: "news" },
  { domain: "bbc.co.uk", type: "news" },
  { domain: "afp.com", type: "news-agency" },
  { domain: "ptinews.com", type: "news-agency" },
  { domain: "pti.in", type: "news-agency" },
  { domain: "npr.org", type: "news" },
  { domain: "dw.com", type: "news" },
  { domain: "sciencedirect.com", type: "research" },
  { domain: "cell.com", type: "research" },
  { domain: "springer.com", type: "research" },
  { domain: "link.springer.com", type: "research" },
  { domain: "plos.org", type: "research" },
  { domain: "bmj.com", type: "research" },
  { domain: "thelancet.com", type: "research" },
  { domain: "nejm.org", type: "research" },
  { domain: "jamanetwork.com", type: "research" },
  { domain: "academic.oup.com", type: "research" },
  { domain: "onlinelibrary.wiley.com", type: "research" },
  { domain: "tandfonline.com", type: "research" },
  { domain: "frontiersin.org", type: "research" },
  { domain: "mdpi.com", type: "research" },
  { domain: "cambridge.org", type: "research" },
  { domain: "indianexpress.com", type: "news" },
  { domain: "thehindu.com", type: "news" },
  { domain: "business-standard.com", type: "business-news" },
  { domain: "livemint.com", type: "business-news" },
  { domain: "hindustantimes.com", type: "news" },
  { domain: "indiatoday.in", type: "news" },
  { domain: "news18.com", type: "news" },
];

function domainInfo(url) {
  try {
    const hostname = new URL(url)
      .hostname
      .toLowerCase()
      .replace(/^www\./, "");

    return TRUSTED.find(
      item =>
        hostname === item.domain ||
        hostname.endsWith("." + item.domain)
    ) || null;
  } catch {
    return null;
  }
}

function strip(html = "") {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 12000);
}

function meta(html, name) {
  const regex = new RegExp(
    `<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']*)["'][^>]*>`,
    "i"
  );

  return html.match(regex)?.[1] || "";
}

function decodeXml(value = "") {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'");
}

async function resolveGoogleNewsUrl(value) {
  const valid = safeUrl(value);
  if (!valid) return null;
  let parsed;
  try { parsed = new URL(valid); } catch { return null; }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "www.bing.com" || hostname === "bing.com") {
    if (parsed.pathname.toLowerCase() !== "/news/apiclick.aspx") return null;
    const target = safeUrl(parsed.searchParams.get("url") || "");
    if (!target) return null;
    try {
      const destination = new URL(target);
      if (destination.protocol !== "https:" || destination.username || destination.password) return null;
      return domainInfo(destination.href) ? destination.href : null;
    } catch {
      return null;
    }
  }

  if (hostname !== "news.google.com") {
    try {
      const direct = new URL(valid);
      return direct.protocol === "https:" && !direct.username && !direct.password && domainInfo(valid) ? valid : null;
    } catch {
      return null;
    }
  }
  const match = parsed.pathname.match(/\/(?:rss\/)?(?:articles|read)\/([^/]+)/i);
  if (!match) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const articleId = decodeURIComponent(match[1]);
    const page = await fetch("https://news.google.com/rss/articles/" + articleId, {
      redirect: "follow", signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; BHARAT-FRONTIERS/1.0)" }
    });
    if (!page.ok) return null;
    const html = await page.text();
    if (html.length > 1000000) return null;
    const signature = html.match(/data-n-a-sg=["']([^"']+)["']/i)?.[1];
    const timestamp = html.match(/data-n-a-ts=["']([^"']+)["']/i)?.[1];
    const resolvedId = html.match(/data-n-a-id=["']([^"']+)["']/i)?.[1] || articleId;
    if (!signature || !timestamp || !Number.isFinite(Number(timestamp))) return null;
    const inner = ["garturlreq", [["X", "X", ["X", "X"], null, null, 1, 1, "IN:en", null, 1, null, null, null, null, null, 0, 1], "X", "X", 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0], resolvedId, Number(timestamp), signature];
    const form = new URLSearchParams({ "f.req": JSON.stringify([[['Fbv4je', JSON.stringify(inner), null, 'generic']]]) });
    const response = await fetch("https://news.google.com/_/DotsSplashUi/data/batchexecute?rpcids=Fbv4je", {
      method: "POST", redirect: "follow", signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; BHARAT-FRONTIERS/1.0)", "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: form.toString()
    });
    if (!response.ok) return null;
    const raw = await response.text();
    const start = raw.indexOf("[[");
    if (start < 0) return null;
    const rows = JSON.parse(raw.slice(start));
    const encoded = rows?.[0]?.[2];
    if (typeof encoded !== "string") return null;
    const decoded = JSON.parse(encoded);
    const publisherUrl = safeUrl(decoded?.[1]);
    if (!publisherUrl || new URL(publisherUrl).protocol !== "https:" || !domainInfo(publisherUrl)) return null;
    return publisherUrl;
  } catch { return null; }
  finally { clearTimeout(timer); }
}

async function inspect(url) {
  const publisherUrl = await resolveGoogleNewsUrl(url);
  if (!publisherUrl) return null;
  const fetched = await fetchTrustedHtml(publisherUrl, {
    allowlist: TRUSTED.map(item => item.domain),
    maxBytes: 1_000_000,
    timeoutMs: 9_000
  });
  if (!fetched) return null;
  const info = domainInfo(fetched.url);
  if (!info) return null;
  const html = fetched.body;
  const title =
    (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ||
      meta(html, "og:title") || fetched.url)
      .replace(/\s+/g, " ")
      .trim();
  const description = meta(html, "description") || meta(html, "og:description");
  const published = meta(html, "article:published_time") || meta(html, "date") || "";
  const excerpt = strip(html);
  if (excerpt.length < 500) return null;
  return {
    title,
    description,
    excerpt,
    url: fetched.url,
    publisher: info.domain,
    source_type: info.type,
    verified: 0,
    published_at: published,
    retrieved_at: new Date().toISOString()
  };
}

async function fetchRssFeed(feed, provider) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(feed, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; BHARAT-FRONTIERS/1.0)",
        "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml"
      }
    });
    if (!response.ok) return { links: [], diagnostic: { provider, status: "http_error", http_status: response.status } };
    const declaredLength = Number(response.headers.get("content-length") || 0);
    if (declaredLength > 1_000_000) return { links: [], diagnostic: { provider, status: "response_too_large", declared_bytes: declaredLength } };
    const xml = await response.text();
    if (xml.length > 1_000_000) return { links: [], diagnostic: { provider, status: "response_too_large", response_chars: xml.length } };
    const links = [
      ...xml.matchAll(/<(?:item|entry)\b[^>]*>[\s\S]*?<link\b([^>]*)>([\s\S]*?)<\/link>[\s\S]*?<\/(?:item|entry)>/gi)
    ].map(match => {
      const href = (match[1] || "").match(/\bhref=["']([^"']+)["']/i)?.[1];
      return decodeXml(href || match[2]).trim();
    }).filter(Boolean);
    const atomLinks = [...xml.matchAll(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?\s*>/gi)].map(match => decodeXml(match[1]).trim());
    const unique = [...new Set([...links, ...atomLinks])];
    return { links: unique, diagnostic: { provider, status: unique.length ? "ok" : "rss_parse_empty", http_status: response.status, response_chars: xml.length, parsed_link_count: unique.length } };
  } catch (error) {
    return { links: [], diagnostic: { provider, status: controller.signal.aborted ? "timeout" : "fetch_error", error_name: String(error?.name || "Error").slice(0, 40) } };
  } finally {
    clearTimeout(timer);
  }
}

async function discoverGoogleNews(topic) {
  const googleFeed = `https://news.google.com/rss/search?q=${encodeURIComponent(topic + " India")}&hl=en-IN&gl=IN&ceid=IN:en`;
  const google = await fetchRssFeed(googleFeed, "google_news");
  if (google.links.length) return { ...google, diagnostic: { ...google.diagnostic, fallback_used: false } };

  const bingFeed = `https://www.bing.com/news/search?q=${encodeURIComponent(topic + " India")}&format=rss&setlang=en-IN&cc=IN`;
  const bing = await fetchRssFeed(bingFeed, "bing_news");
  if (bing.links.length) return { ...bing, diagnostic: { ...bing.diagnostic, fallback_used: true, primary_diagnostic: google.diagnostic } };
  return { links: [], diagnostic: { status: "all_feeds_unavailable", primary_diagnostic: google.diagnostic, fallback_diagnostic: bing.diagnostic } };
}
export async function onRequestOptions() {
  return json({ ok: true });
}

export async function onRequestPost(context) {

  const auth =
    requireAdmin(
      context.request,
      context.env
    );

  if (!auth.ok) {
    return auth.response;
  }

  const body =
    await readJson(context.request);

  const urls =
    Array.isArray(body.urls)
      ? body.urls
      : [];

  const topic =
    String(body.topic || "").trim();

  let candidates = urls.filter(Boolean);

  let feedDiagnostic = { status: "not_requested" };

  if (topic) {
    const discovered = await discoverGoogleNews(topic);
    candidates.push(...discovered.links);
    feedDiagnostic = discovered.diagnostic;
  }

  const uniqueCandidates = [
    ...new Set(candidates)
  ];

  const sources = [];
  const inspectedCandidates = uniqueCandidates.slice(0, 12);
  let inspectedCount = 0;

  for (let i = 0; i < inspectedCandidates.length; i += 4) {
    const batch = inspectedCandidates.slice(i, i + 4);
    const results = await Promise.all(batch.map(candidate => inspect(candidate)));
    inspectedCount += batch.length;
    sources.push(...results.filter(Boolean));
    if (sources.length >= 8) break;
  }

  // Google News can return syntactically valid RSS links whose publisher
  // redirects cannot be resolved. In that case, try Bing News before
  // declaring that no eligible sources exist.
  let secondaryFallbackDiagnostic = null;
  if (
    topic &&
    sources.length === 0 &&
    feedDiagnostic.provider === "google_news" &&
    feedDiagnostic.fallback_used !== true
  ) {
    const bingFeed = `https://www.bing.com/news/search?q=${encodeURIComponent(topic + " India")}&format=rss&setlang=en-IN&cc=IN`;
    const bing = await fetchRssFeed(bingFeed, "bing_news_after_google_rejection");
    secondaryFallbackDiagnostic = bing.diagnostic;
    const fallbackCandidates = [...new Set(bing.links)].slice(0, 12);
    for (const candidate of fallbackCandidates) {
      if (!uniqueCandidates.includes(candidate)) uniqueCandidates.push(candidate);
    }
    for (let i = 0; i < fallbackCandidates.length; i += 4) {
      const batch = fallbackCandidates.slice(i, i + 4);
      const results = await Promise.all(batch.map(candidate => inspect(candidate)));
      inspectedCount += batch.length;
      sources.push(...results.filter(Boolean));
      if (sources.length >= 8) break;
    }
  }

  return json({
    ok: true,
    topic,
    candidate_count: uniqueCandidates.length,
    inspected_count: inspectedCount,
    rejected_count: inspectedCount - sources.length,
    feed_diagnostic: feedDiagnostic,
    secondary_fallback_diagnostic: secondaryFallbackDiagnostic,
    sources: sources.slice(0, 8),
    message: sources.length
      ? "Publisher-eligible source candidates returned; independent claim verification has not been performed."
      : "No publisher-eligible article URLs could be resolved from the approved source domains."
  });
}