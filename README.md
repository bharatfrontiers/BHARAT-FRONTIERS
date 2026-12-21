# BHARAT FRONTIERS — Final Monthly Publication System

## Publication model

1. **Layout 1 — Homepage:** permanent topic/category structure; current-month headlines, images and stories change monthly.
2. **Layout 2 — Article page:** every homepage story opens a separate page. An article page uses **one relevant photo or no photo**. Related stories are text-only cards.
3. **Monthly E-Paper:** a month-to-date publication that records the important developments covered during the issue period. Older issues remain archived.

## Source-integrity rule

**NO VERIFIED SOURCE = NO PUBLICATION.**

The publication agent must:
- discover or accept candidate sources;
- verify that the final URL is reachable;
- verify that the final domain belongs to an approved/reputable source class;
- retrieve source evidence;
- generate only claims supported by the retrieved evidence;
- attach source markers and a Sources & References section;
- provide a **For More Info** section with direct links to reputed resources;
- block the article when the evidence is insufficient.

The system must never fill gaps with invented facts, numbers, quotations, events, dates or references.

## Monthly editor command

The intended workflow is:

Editor command
→ discover current sources
→ verify sources
→ generate article drafts
→ generate one optional article image
→ build monthly issue material
→ editorial review/edit
→ approve
→ publish

The editor can edit the generated material before publication.

## AI image generation

Workers AI supports text-to-image models such as FLUX.1 schnell. The package includes `functions/api/generate-image.js`. For persistent image storage, configure an R2 bucket with the `MEDIA` binding. Without R2, the endpoint returns a preview data URI only.


## Comments & Queries
- Every published, source-verified article includes a Comments & Queries section.
- No reader login and no e-mail verification are required.
- Name and e-mail are mandatory for submission.
- The e-mail address is stored for editorial response only and is never displayed publicly.
- Readers can choose Comment or Query.
- Submissions enter pending moderation before appearing publicly.
- The Admin area includes a Comments & Queries moderation desk.
- A lightweight honeypot and duplicate-submission cooldown provide basic spam protection.

## Cloudflare

Pages Functions run server-side and can use D1 and Workers AI bindings. Local development is through Wrangler, not `python -m http.server`.

Recommended local command:

`npx wrangler pages dev .`

For local bindings, Wrangler supports D1 and AI flags, e.g. `--d1 DB=<DATABASE_ID> --ai AI`.

## Important

The supplied placeholder D1/R2 IDs must be replaced with real Cloudflare resources before deployment. Do not claim the live AI workflow is active until those bindings have been configured and tested.


## Evidence gate implementation status

The autonomous-publishing foundation is being introduced on a separate branch. The claim-evidence workflow now:

- re-fetches candidate source URLs and validates the final redirect host against the trusted-domain allowlist;
- stores retrieved source excerpts and source-host metadata;
- requires source markers on each article paragraph;
- asks an evidence-audit pass to assess each paragraph against its cited excerpts;
- stores paragraph-to-source mappings in `article_evidence`;
- blocks publication when mappings are missing, source hosts are not distinct, or a paragraph lacks a passing assessment;
- invalidates the evidence gate and removes prior mappings when an administrator edits article body content;
- prevents the ordinary article-edit endpoint from setting an article directly to `published`;
- records content/metadata edits and emergency unpublishing in `article_audit_log`, with an authenticated audit-history endpoint.

**Important limitation:** automated language-model evidence assessment is a screening control, not proof of factual truth or source independence. Two different domains may repeat the same underlying report. High-impact, medical, legal, safety, election, or conflict claims require stronger primary-source corroboration and/or editorial escalation. A passing machine check must not be described as a guarantee of correctness.

Monthly batch generation currently creates drafts with a blocked source gate. It does not bypass the claim-level evidence workflow.

## Deployment status

This branch is implementation work only. The production site has not been changed by these commits. Scheduled discovery, automatic publication, daily reports, monthly issue publication, and Cloudflare deployment must remain disabled until migrations, API behavior, frontend data paths, cron handlers, and end-to-end tests have been completed and verified against the configured Cloudflare D1/Workers AI environment.

## Scheduled autonomous publishing (separate Worker)

The scheduled runner is intentionally a separate Cloudflare Worker. Pages Functions do not receive the Worker Cron Trigger event directly.

- Every three hours (`0 */3 * * *`, UTC), it discovers sources across all 15 approved categories.
- It generates **at most one article per run** to constrain volume and AI spend.
- It removes source URLs already attached to existing articles before generation.
- It calls the existing article-generation evidence gate, then the publication endpoint. A failed gate leaves the article unpublished.
- The daily editorial report is generated at 03:30 UTC (09:00 India Standard Time) and stored in `editorial_reports`.
- Reports are available through authenticated `GET /api/automation-reports` using the existing `X-Admin-Key` header.

### Deployment prerequisites — not yet activated

1. Apply the new D1 migration from the repository root:
   `npx wrangler d1 migrations apply bharat-frontiers-db --remote --config automation-worker/wrangler.toml`
2. Set the scheduled Worker secret to the **same value** as the Pages `ADMIN_KEY` secret:
   `npx wrangler secret put ADMIN_KEY --config automation-worker/wrangler.toml`
3. Confirm the Pages project has the `DB`, `AI`, and `ADMIN_KEY` bindings/secrets configured.
4. Deploy the separate scheduled Worker:
   `npx wrangler deploy --config automation-worker/wrangler.toml`
5. Confirm the Worker health endpoint and first scheduled run, then inspect `agent_runs` and `editorial_reports`.

Do not deploy the Worker before applying migrations `0009_autonomous_automation.sql` and `0010_article_audit_log.sql`. The schedule is defined in the Worker config but does not run until that Worker is deployed.

**Operational limitation:** this first scheduler scans every category but publishes no more than one article per three-hour cycle. It is not a promise of one article per category per cycle. The trusted-domain allowlist and Google News RSS discovery may return no eligible stories; in that case it deliberately publishes nothing. The current daily report is stored in D1 and exposed to authenticated admins; it is not emailed or pushed as a notification.
