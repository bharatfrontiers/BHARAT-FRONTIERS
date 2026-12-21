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
  { domain: "acm.org", type: "research" }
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

async function inspect(url) {
  const fetched = await fetchTrustedHtml(url, {
    allowlist: [...TRUSTED.map(item => item.domain), "news.google.com"],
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
      .replace(/\\s+/g, " ")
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
    verified: 1,
    published_at: published,
    retrieved_at: new Date().toISOString()
  };
}

async function discoverGoogleNews(topic) {

  const feed =
    `https://news.google.com/rss/search?q=${
      encodeURIComponent(topic + " India")
    }&hl=en-IN&gl=IN&ceid=IN:en`;

  try {

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(feed, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "BHARAT-FRONTIERS/1.0"
      }
    });

    if (!response.ok) {
      clearTimeout(timer);
      return [];
    }
    const declaredLength = Number(response.headers.get("content-length") || 0);
    if (declaredLength > 1_000_000) {
      clearTimeout(timer);
      return [];
    }
    const xml = await response.text();
    clearTimeout(timer);
    if (xml.length > 1_000_000) return [];

    const links = [
      ...xml.matchAll(
        /<item>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?<\/item>/gi
      )
    ]
      .map(match => decodeXml(match[1]).trim())
      .filter(Boolean);

    return links;

  } catch {
    return [];
  }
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

  if (topic) {

    const discovered =
      await discoverGoogleNews(topic);

    candidates.push(...discovered);

  }

  const uniqueCandidates = [
    ...new Set(candidates)
  ];

  const sources = [];

  for (
    const candidate
    of uniqueCandidates.slice(0, 20)
  ) {

    const source =
      await inspect(candidate);

    if (source) {
      sources.push(source);
    }

    if (sources.length >= 10) {
      break;
    }
  }

  return json({
    ok: true,
    topic,
    sources: sources.slice(0, 10),
    message: sources.length
      ? "Verified source candidates returned."
      : "No verified trusted sources were found."
  });
}