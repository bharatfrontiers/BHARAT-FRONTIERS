const TRUSTED_SOURCE_HOSTS = [
  "gov.in", "nic.in", "isro.gov.in", "dst.gov.in", "meity.gov.in",
  "pib.gov.in", "niti.gov.in", "education.gov.in", "dos.gov.in",
  "drdo.gov.in", "csir.res.in", "iisc.ac.in", "iit.ac.in",
  "who.int", "un.org", "worldbank.org", "oecd.org", "wto.org",
  "nature.com", "science.org", "ieee.org", "acm.org",
  "reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "afp.com",
  "ptinews.com", "pti.in", "npr.org", "dw.com",
  "sciencedirect.com", "cell.com", "springer.com", "link.springer.com",
  "plos.org", "bmj.com", "thelancet.com", "nejm.org", "jamanetwork.com",
  "academic.oup.com", "onlinelibrary.wiley.com", "tandfonline.com",
  "frontiersin.org", "mdpi.com", "cambridge.org",
  "pmc.ncbi.nlm.nih.gov", "pubmed.ncbi.nlm.nih.gov",
  "indianexpress.com", "thehindu.com", "business-standard.com", "livemint.com",
  "hindustantimes.com", "indiatoday.in", "news18.com"
];

export function sourceHost(value) {
  try { const host = new URL(value).hostname.toLowerCase(); return host.startsWith("www.") ? host.slice(4) : host; }
  catch { return ""; }
}

export function isTrustedSourceHost(host, allowlist = TRUSTED_SOURCE_HOSTS) {
  return allowlist.some(domain => host === domain || host.endsWith("." + domain));
}

function checkedHttpsUrl(value, allowlist) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const rawHost = url.hostname.toLowerCase();
    const host = rawHost.startsWith("www.") ? rawHost.slice(4) : rawHost;
    if (!isTrustedSourceHost(host, allowlist)) return null;
    return url;
  } catch {
    return null;
  }
}

async function readLimited(response, maxBytes) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let total = 0;
  let output = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("Source response exceeded the size limit");
    }
    output += decoder.decode(value, { stream: true });
  }
  output += decoder.decode();
  return output;
}

export async function fetchTrustedHtml(value, options = {}) {
  const allowlist = options.allowlist || TRUSTED_SOURCE_HOSTS;
  const maxBytes = options.maxBytes || 1_000_000;
  const timeoutMs = options.timeoutMs || 9_000;
  let current = checkedHttpsUrl(value, allowlist);
  if (!current) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= 5; hop++) {
      const response = await fetch(current.href, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "BHARAT-FRONTIERS/1.0 source-verifier" }
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location || hop === 5) return null;
        current = checkedHttpsUrl(new URL(location, current).href, allowlist);
        if (!current) return null;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      if (!contentType.includes("text/html")) {
        await response.body?.cancel();
        return null;
      }
      const declaredLength = Number(response.headers.get("content-length") || 0);
      if (declaredLength > maxBytes) {
        await response.body?.cancel();
        return null;
      }
      const body = await readLimited(response, maxBytes);
      return {
        url: current.href,
        host: current.hostname.toLowerCase().startsWith("www.") ? current.hostname.slice(4).toLowerCase() : current.hostname.toLowerCase(),
        contentType,
        body
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
