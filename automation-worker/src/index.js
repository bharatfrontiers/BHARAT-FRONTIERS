const CATEGORIES = [
  { slug: "research", name: "Research" },
  { slug: "technology", name: "Technology" },
  { slug: "education", name: "Education" },
  { slug: "society", name: "Society" },
  { slug: "culture", name: "Culture" },
  { slug: "technology-innovation", name: "Technology & Innovation" },
  { slug: "environment", name: "Environment" },
  { slug: "economy", name: "Economy" },
  { slug: "science", name: "Science" },
  { slug: "health", name: "Health & Biomedical Research" },
  { slug: "india", name: "India" },
  { slug: "world", name: "World" },
  { slug: "policy", name: "Policy" },
  { slug: "business", name: "Business & Industry" },
  { slug: "explainer", name: "Explainers" }
];

const uid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

function hostOf(value) {
  try { return new URL(value).hostname.toLowerCase().replace(/^www\./, ""); }
  catch { return ""; }
}

async function sitePost(env, path, payload) {
  const base = String(env.SITE_BASE_URL || "").replace(/\/$/, "");
  if (!base || !env.ADMIN_KEY) throw new Error("SITE_BASE_URL or ADMIN_KEY secret is missing");
  const response = await fetch(base + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Admin-Key": env.ADMIN_KEY
    },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

async function acquireLock(db, key, ownerToken) {
  const now = nowIso();
  const lease = new Date(Date.now() + 150 * 60 * 1000).toISOString();
  const result = await db.prepare(
    `INSERT INTO automation_locks(lock_key,lease_until,updated_at,owner_token)
     VALUES(?,?,?,?)
     ON CONFLICT(lock_key) DO UPDATE SET
       lease_until=excluded.lease_until,
       updated_at=excluded.updated_at,
       owner_token=excluded.owner_token
     WHERE automation_locks.lease_until < ?`
  ).bind(key, lease, now, ownerToken, now).run();
  return Number(result.meta?.changes || 0) === 1;
}

async function releaseLock(db, key, ownerToken) {
  await db.prepare("DELETE FROM automation_locks WHERE lock_key=? AND owner_token=?").bind(key, ownerToken).run();
}

async function filterNewSources(db, sources) {
  const fresh = [];
  for (const source of sources) {
    const row = await db.prepare(
      "SELECT id FROM sources WHERE url=? LIMIT 1"
    ).bind(source.url).first();
    if (!row) fresh.push(source);
  }
  return fresh;
}

async function runDiscovery(env, scheduledTime, mode = "scheduled") {
  const db = env.DB;
  const runId = uid();
  const started = nowIso();
  const lockToken = uid();
  const locked = await acquireLock(db, "autonomous-publisher", lockToken);
  if (!locked) return { skipped: true, reason: "Another scheduled publishing run holds the lease." };

  await db.prepare(
    "INSERT INTO agent_runs(id,command,status,started_at,message) VALUES(?,?,?,?,?)"
  ).bind(runId, mode === "manual" ? "manual-discovery-publish" : "scheduled-discovery-publish", "running", started, `${mode === "manual" ? "Manual" : "Scheduled"} run started.`).run();

  const scheduledAtMs = Number(scheduledTime);
  const effectiveScheduledAt = Number.isFinite(scheduledAtMs) && scheduledAtMs > 0
    ? scheduledAtMs
    : Date.now();

  const summary = {
    run_id: runId,
    mode,
    scheduled_at: new Date(effectiveScheduledAt).toISOString(),
    categories_scanned: 0,
    categories_with_candidates: 0,
    duplicate_candidates_skipped: 0,
    research_fallback_attempted: false,
    research_fallback_used: false,
    research_sources_found: 0,
    articles_generated: 0,
    articles_published: 0,
    monthly_issue_updated: false,
    blocked_or_failed: [],
    published: []
  };

  try {
    const candidates = [];
    // Rotate through the full editorial taxonomy in overlapping groups so each
    // three-hour cycle remains bounded while every category is revisited regularly.
    const cycleIndex = Math.floor(effectiveScheduledAt / (3 * 60 * 60 * 1000)) % CATEGORIES.length;
    const categoriesForRun = Array.from(
      { length: Math.min(7, CATEGORIES.length) },
      (_, index) => CATEGORIES[(cycleIndex + index) % CATEGORIES.length]
    );
    for (const category of categoriesForRun) {
      summary.categories_scanned++;
      const topic = `${category.name} India latest developments`;
      const discovered = await sitePost(env, "/api/discover-sources", { topic });
      if (!discovered.ok || !Array.isArray(discovered.data.sources)) {
        summary.blocked_or_failed.push({
          category: category.slug,
          stage: "discovery",
          reason: discovered.data.error || discovered.data.message || `HTTP ${discovered.status}`
        });
        continue;
      }
      const sources = discovered.data.sources;
      const hosts = new Set(sources.map(s => hostOf(s.url)).filter(Boolean));
      if (!sources.length) continue;
      summary.categories_with_candidates++;
      candidates.push({ category, topic, sources, host_count: hosts.size });
    }

    candidates.sort((a, b) => b.host_count - a.host_count);
    let chosen = null;
    let freshSources = [];
    for (const candidate of candidates) {
      const unused = await filterNewSources(db, candidate.sources);
      if (unused.length >= 1) {
        chosen = candidate;
        freshSources = unused;
        break;
      }
      summary.duplicate_candidates_skipped++;
    }

    if (!chosen) {
      // News discovery is preferred. If it yields no fresh eligible source,
      // search open-access journal literature and create a clearly labelled
      // research-informed editorial instead of inventing a news event.
      summary.research_fallback_attempted = true;
      const fallbackCategory = categoriesForRun.find(category =>
        ["health", "science", "research"].includes(category.slug)
      ) || categoriesForRun[0];
      const research = await sitePost(env, "/api/discover-research", {
        topic: fallbackCategory.name
      });
      if (!research.ok || !Array.isArray(research.data.sources)) {
        summary.blocked_or_failed.push({
          category: fallbackCategory.slug,
          stage: "research-fallback-discovery",
          reason: research.data.error || research.data.message || `HTTP ${research.status}`
        });
      } else {
        summary.research_sources_found = research.data.sources.length;
        const unusedResearch = await filterNewSources(db, research.data.sources);
        if (unusedResearch.length) {
          chosen = {
            category: fallbackCategory,
            topic: `${fallbackCategory.name}: evidence and emerging research`,
            editorial_mode: "original_scientific_story"
          };
          freshSources = unusedResearch;
          summary.research_fallback_used = true;
        } else {
          summary.blocked_or_failed.push({
            category: fallbackCategory.slug,
            stage: "research-fallback-selection",
            reason: "No new open-access research full-text sources were available."
          });
        }
      }
    }

    if (!chosen) {
      summary.blocked_or_failed.push({
        stage: "selection",
        reason: "Neither news discovery nor open-access research discovery produced a fresh eligible source. No unsupported article was generated."
      });
    } else {
      const generated = await sitePost(env, "/api/generate-article", {
        topic: chosen.topic,
        section: chosen.category.slug,
        type: chosen.editorial_mode ? "feature" : "news-analysis",
        editorial_mode: chosen.editorial_mode || null,
        sources: freshSources.slice(0, 6).map(s => ({ url: s.url }))
      });

      if (!generated.ok || !generated.data.article?.id) {
        summary.blocked_or_failed.push({
          category: chosen.category.slug,
          stage: "generation-evidence-gate",
          reason: generated.data.error || `HTTP ${generated.status}`,
          details: generated.data.diagnostic || generated.data.blocked_paragraph || null
        });
      } else {
        summary.articles_generated++;
        const article = generated.data.article;
        const published = await sitePost(env, "/api/publish-article", { id: article.id });
        if (published.ok && published.data.status === "published") {
          summary.articles_published++;
          summary.published.push({
            id: article.id,
            slug: article.slug,
            title: article.title,
            category: chosen.category.slug
          });
          const issueUpdate = await sitePost(env, "/api/automation-monthly-issue", {
            month: new Date().toISOString().slice(0, 7)
          });
          if (issueUpdate.ok && issueUpdate.data.ok) {
            summary.monthly_issue_updated = !issueUpdate.data.skipped;
          } else {
            summary.blocked_or_failed.push({
              stage: "monthly-issue-assembly",
              article_id: article.id,
              reason: issueUpdate.data.error || issueUpdate.data.reason || `HTTP ${issueUpdate.status}`
            });
          }
        } else {
          summary.blocked_or_failed.push({
            category: chosen.category.slug,
            article_id: article.id,
            stage: "publication-gate",
            reason: published.data.error || `HTTP ${published.status}`
          });
        }
      }
    }

    const finished = nowIso();
    const runStatus = summary.blocked_or_failed.length ? "completed_with_warnings" : "completed";
    await db.prepare(
      "UPDATE agent_runs SET status=?,finished_at=?,message=? WHERE id=?"
    ).bind(runStatus, finished, JSON.stringify(summary), runId).run();
    return summary;
  } catch (error) {
    const finished = nowIso();
    summary.blocked_or_failed.push({ stage: "runtime", reason: String(error?.message || error) });
    await db.prepare(
      "UPDATE agent_runs SET status=?,finished_at=?,message=? WHERE id=?"
    ).bind("failed", finished, JSON.stringify(summary), runId).run();
    return summary;
  } finally {
    await releaseLock(db, "autonomous-publisher", lockToken);
  }
}

async function writeDailyReport(env) {
  const db = env.DB;
  const end = new Date();
  const start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
  const periodStart = start.toISOString();
  const periodEnd = end.toISOString();

  const [published, drafts, runs, failures, bySection, runRows] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS count FROM articles WHERE status='published' AND published_at>=?").bind(periodStart).first(),
    db.prepare("SELECT COUNT(*) AS count FROM articles WHERE status='draft' AND created_at>=?").bind(periodStart).first(),
    db.prepare("SELECT COUNT(*) AS count FROM agent_runs WHERE started_at>=? AND command='scheduled-discovery-publish'").bind(periodStart).first(),
    db.prepare("SELECT COUNT(*) AS count FROM agent_runs WHERE started_at>=? AND command='scheduled-discovery-publish' AND status IN ('failed','completed_with_warnings')").bind(periodStart).first(),
    db.prepare("SELECT section,COUNT(*) AS count FROM articles WHERE status='published' AND published_at>=? GROUP BY section ORDER BY count DESC").bind(periodStart).all(),
    db.prepare("SELECT id,status,started_at,finished_at,message FROM agent_runs WHERE started_at>=? AND command='scheduled-discovery-publish' ORDER BY started_at DESC LIMIT 20").bind(periodStart).all()
  ]);

  const parsedRuns = (runRows.results || []).map(row => {
    let detail = {};
    try { detail = JSON.parse(row.message || "{}"); } catch {}
    return {
      run_id: row.id,
      status: row.status,
      started_at: row.started_at,
      finished_at: row.finished_at,
      categories_scanned: Number(detail.categories_scanned || 0),
      categories_with_candidates: Number(detail.categories_with_candidates || 0),
      articles_generated: Number(detail.articles_generated || 0),
      articles_published: Number(detail.articles_published || 0),
      duplicate_candidates_skipped: Number(detail.duplicate_candidates_skipped || 0),
      blocked_or_failed_count: Array.isArray(detail.blocked_or_failed) ? detail.blocked_or_failed.length : 0,
      blocked_or_failed: Array.isArray(detail.blocked_or_failed) ? detail.blocked_or_failed : [],
      published: Array.isArray(detail.published) ? detail.published : []
    };
  });

  const report = {
    generated_at: nowIso(),
    period_start: periodStart,
    period_end: periodEnd,
    scheduled_runs: Number(runs?.count || 0),
    failed_runs: Number(failures?.count || 0),
    articles_published: Number(published?.count || 0),
    drafts_created: Number(drafts?.count || 0),
    categories_scanned: parsedRuns.reduce((sum, run) => sum + run.categories_scanned, 0),
    categories_with_candidates: parsedRuns.reduce((sum, run) => sum + run.categories_with_candidates, 0),
    duplicate_candidates_skipped: parsedRuns.reduce((sum, run) => sum + run.duplicate_candidates_skipped, 0),
    blocked_or_failed_count: parsedRuns.reduce((sum, run) => sum + run.blocked_or_failed_count, 0),
    published_by_category: bySection.results || [],
    run_details: parsedRuns,
    editorial_rule: "PUBLISHER_ELIGIBLE_AUTO_PUBLICATION_HUMAN_REVIEW",
    note: "Publisher eligibility is not independent fact verification. Review every automatically published article and correct or unpublish errors promptly."
  };

  await db.prepare(
    "INSERT INTO editorial_reports(id,generated_at,period_start,period_end,summary_json) VALUES(?,?,?,?,?)"
  ).bind(uid(), report.generated_at, periodStart, periodEnd, JSON.stringify(report)).run();

  return report;
}

export default {
  async scheduled(controller, env, ctx) {
    if (!env.DB) throw new Error("D1 binding DB is not configured");
    // One daily invocation performs the publishing run and then records its report.
    // 18:30 UTC is 00:00 the following day in Asia/Kolkata.
    await runDiscovery(env, controller.scheduledTime);
    await writeDailyReport(env);
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/diagnose-auth" && request.method === "POST") {
      const suppliedKey = request.headers.get("X-Admin-Key") || "";
      if (!env.ADMIN_KEY || suppliedKey !== env.ADMIN_KEY) {
        return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
      }
      try {
        const result = await sitePost(env, "/api/discover-sources", {
          topic: "Bharat Frontiers authentication diagnostic"
        });
        return Response.json({
          ok: result.ok,
          pages_status: result.status,
          pages_error: result.data?.error || null,
          candidate_count: Number(result.data?.candidate_count || 0),
          source_count: Array.isArray(result.data?.sources) ? result.data.sources.length : 0
        }, { status: result.ok ? 200 : 502 });
      } catch (error) {
        return Response.json({
          ok: false,
          error: String(error?.message || error)
        }, { status: 502 });
      }
    }

    if (url.pathname === "/health") {
      return Response.json({
        ok: true,
        service: "bharat-frontiers-automation",
        manual_run_enabled: Boolean(env.ADMIN_KEY),
        schedules: ["30 18 * * *"],
        schedule_note: "Schedule strings are configuration metadata; this endpoint cannot confirm that Cron Triggers are deployed or executing."
      });
    }

    // Manual execution is available in Production, but only to callers with
    // the same administrator secret used by the Pages publishing endpoints.
    // It shares the scheduled pipeline lock and source-URL duplicate checks.
    if (url.pathname === "/run" && request.method === "POST") {
      const suppliedKey = request.headers.get("X-Admin-Key") || "";
      if (!env.ADMIN_KEY || suppliedKey !== env.ADMIN_KEY) {
        return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
      }
      if (!env.DB) {
        return Response.json({ ok: false, error: "D1 binding DB is not configured" }, { status: 500 });
      }
      const summary = await runDiscovery(env, Date.now(), "manual");
      return Response.json({ ok: true, summary });
    }

    return new Response("Not found", { status: 404 });
  }
};
