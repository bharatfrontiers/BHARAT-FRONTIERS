import { json, readJson, requireAdmin } from "./_utils.js";

const STOP_WORDS = new Set(["india", "latest", "developments", "technology", "and", "the", "for", "with"]);

function buildQuery(topic) {
  const terms = String(topic || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter(term => term.length > 2 && !STOP_WORDS.has(term))
    .slice(0, 6);
  const selected = terms.length ? terms : ["science"];
  const expression = selected.map(term => `TITLE_ABS:${term} OR ABSTRACT:${term}`).join(" OR ");
  return `OPEN_ACCESS:Y AND (${expression})`;
}

export async function onRequestOptions() {
  return json({ ok: true });
}

export async function onRequestPost(context) {
  const auth = requireAdmin(context.request, context.env);
  if (!auth.ok) return auth.response;

  const body = await readJson(context.request);
  const topic = String(body.topic || "").trim();
  if (!topic) return json({ error: "topic is required" }, 400);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const endpoint = new URL("https://www.ebi.ac.uk/europepmc/webservices/rest/search");
    const currentYear = new Date().getUTCFullYear();
    endpoint.searchParams.set("query", `${buildQuery(topic)} AND FIRST_PDATE:[${currentYear - 5}-01-01 TO ${currentYear}-12-31]`);
    endpoint.searchParams.set("format", "json");
    endpoint.searchParams.set("pageSize", "12");
    endpoint.searchParams.set("sort_date", "y");

    const response = await fetch(endpoint, {
      signal: controller.signal,
      headers: { "accept": "application/json", "user-agent": "BHARAT-FRONTIERS/1.0 research-discovery" }
    });
    if (!response.ok) {
      return json({ ok: false, error: "Europe PMC research discovery failed.", upstream_status: response.status, sources: [] }, 502);
    }

    const data = await response.json();
    const results = Array.isArray(data?.resultList?.result) ? data.resultList.result : [];
    const seen = new Set();
    const sources = results
      .filter(item => item.isOpenAccess === "Y" && item.pmcid && item.isPreprint !== "Y")
      .map(item => {
        const url = `https://pmc.ncbi.nlm.nih.gov/articles/${encodeURIComponent(item.pmcid)}/`;
        return {
          title: String(item.title || "Untitled research publication").replace(/\s+/g, " ").trim(),
          url,
          publisher: String(item.journalTitle || item.bookOrReportDetails?.publisher || "Europe PMC indexed journal"),
          source_type: "research-publication",
          published_at: item.firstPublicationDate || (item.pubYear ? `${item.pubYear}-01-01` : null),
          doi: item.doi || null,
          pmid: item.pmid || null,
          pmcid: item.pmcid
        };
      })
      .filter(item => {
        if (seen.has(item.url)) return false;
        seen.add(item.url);
        return true;
      })
      .slice(0, 8);

    return json({
      ok: true,
      topic,
      provider: "Europe PMC",
      query: buildQuery(topic),
      candidate_count: results.length,
      open_access_full_text_count: sources.length,
      sources,
      note: "Candidates are open-access records indexed by Europe PMC. The article-generation endpoint must retrieve and validate each full-text page before use; indexing is not independent claim verification."
    });
  } catch (error) {
    return json({
      ok: false,
      error: "Research discovery request failed.",
      diagnostic: {
        error_name: String(error?.name || "Error").slice(0, 60),
        timed_out: controller.signal.aborted
      },
      sources: []
    }, 502);
  } finally {
    clearTimeout(timer);
  }
}
