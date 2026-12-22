# BHARAT FRONTIERS — Final Monthly Publication System

## Publication model

1. **Layout 1 — Homepage:** permanent topic/category structure; current-month headlines, images and stories change monthly.
2. **Layout 2 — Article page:** every homepage story opens a separate page. An article page uses **one relevant photo or no photo**. Related stories are text-only cards.
3. **Monthly E-Paper:** a month-to-date publication that records the important developments covered during the issue period. Older issues remain archived.

## Source-integrity rule

**NO TRUSTED PUBLISHER-ELIGIBLE SOURCE = NO PUBLICATION.**

The publishing workflow must:
- discover candidate sources from news feeds;
- resolve the final article URL and validate its HTTPS publisher host against the approved allowlist;
- retrieve source material using bounded, redirect-checked requests;
- generate an original summary from the supplied source material;
- preserve attribution and source links, with source markers on factual paragraphs;
- avoid reproducing source articles wholesale or inventing unsupported facts, numbers, quotations, events, dates, or references.

Publisher eligibility is a source-quality filter, not independent fact verification. Articles published through this path must not be described as independently verified. Human review after publication remains necessary.

## Automated publishing workflow

Scheduled Worker
→ scan the configured categories
→ discover and screen trusted-publisher sources
→ generate an original attributed article
→ publish when structural and publisher-eligibility checks pass
→ assemble/update the current monthly issue
→ human editorial review and correction after publication

Editors review and correct the automatically published material afterward; this workflow does not wait for pre-publication approval.

## AI image generation

Workers AI supports text-to-image models such as FLUX.1 schnell. The package includes `functions/api/generate-image.js`. For persistent image storage, configure an R2 bucket with the `MEDIA` binding. Without R2, the endpoint returns a preview data URI only.


## Comments & Queries
- Every published article includes a Comments & Queries section.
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

The Pages and scheduled-Worker Wrangler configurations currently contain the same D1 database ID (`c161da05-6866-4c0a-91e4-39b4885c3a0b`). This value is configured in source control but has not been independently verified against the active Cloudflare account in this implementation session. Confirm that the database exists and that the Pages project has the matching `DB`, `AI`, and `ADMIN_KEY` bindings/secrets before deployment. Do not claim the live AI workflow is active until those bindings have been tested.


## Publisher-eligibility publication implementation status

The autonomous-publishing branch implements a publisher-eligibility workflow:

- resolves candidate URLs and checks the final HTTPS host against the trusted-source allowlist;
- retrieves source excerpts with bounded requests and redirect validation;
- stores source-host metadata and source excerpts;
- generates original article text with paragraph-level source markers;
- requires structural checks, a trusted publisher source record, matching host metadata, and a sufficiently long retrieved excerpt before publication;
- records the publication basis as `publisher_eligible` and leaves the source's independent-verification flag unset;
- includes publisher-eligible articles in public article and monthly-issue retrieval paths.

**Important limitation:** this workflow does not perform independent claim-level verification or establish factual truth. It screens source provenance and article structure. Do not label publisher-eligible articles as independently verified. Human review after publication is required, with prompt correction or unpublishing if errors are found.

## Production release verification

The repository contains the Production Pages and scheduled Worker configurations. Configuration in source control does not prove that the Worker is deployed, that its Cron Triggers are active, or that its Production bindings and secrets are valid. Before declaring automated publishing operational, verify the deployed Production Worker, its `DB` binding to `bharat-frontiers-db`, the `ADMIN_KEY` secret, Workers AI on Pages, both Cron Triggers, and a real scheduled run recorded in `agent_runs`.

Production is the only supported publishing environment. Preview-specific Worker and migration configurations are intentionally not maintained in this repository. Do not point a Worker or migration command at any database other than the explicitly confirmed Production database.

## Scheduled autonomous publishing (separate Worker)

The scheduled runner is a separate Cloudflare Worker because Pages Functions do not receive Worker Cron Trigger events directly.

- The configured discovery schedule is every three hours (`0 */3 * * *`, UTC).
- The configured daily editorial report schedule is 03:30 UTC (09:00 India Standard Time); reports are stored in `editorial_reports`.
- The Worker rotates through all **15 public editorial categories** in overlapping groups of up to seven per three-hour run: Research, Technology, Education, Society, Culture, Technology & Innovation, Environment, Economy, Science, Health, India, World, Policy, Business, and Explainers.
- It scans a rotating group of up to seven categories per run and generates/publishes at most one new article per three-hour run to constrain volume and AI spend. Across successive runs, the full 15-category taxonomy is revisited.
- It skips source URLs already present in the sources table.
- It calls the article-generation endpoint and then the publisher-eligibility publication endpoint. A failed structural or publisher-eligibility check leaves the article unpublished.
- After successful publication, it requests monthly issue assembly.
- Reports are available through authenticated `GET /api/automation-reports` using the `X-Admin-Key` header.

The cron expressions in configuration are not proof that the Worker is deployed or that cron executions have occurred. Source publication dates are retained when exposed by publisher metadata and displayed in the article reference list.

### Preview-first deployment prerequisites — production remains protected

1. Apply migrations to the **separate Preview D1 database only**. The dedicated config contains the Preview database ID and does not point at production:
   `npx wrangler d1 migrations list bharat-frontiers-preview-db --remote --config wrangler.preview-migrations.jsonc`
2. After confirming the target is `bharat-frontiers-preview-db`, apply the migrations:
   `npx wrangler d1 migrations apply bharat-frontiers-preview-db --remote --config wrangler.preview-migrations.jsonc`
3. Confirm the Pages Preview environment has the Preview D1 binding, Workers AI binding, and an `ADMIN_KEY` secret. Set the Preview Pages secret in Cloudflare Dashboard without sharing it in chat.
4. The isolated Preview Worker config is `automation-worker/wrangler.preview.toml`. Set its `ADMIN_KEY` secret to the same value as the Pages Preview secret, then deploy:
   `npx wrangler secret put ADMIN_KEY --config automation-worker/wrangler.preview.toml`
   `npx wrangler deploy --config automation-worker/wrangler.preview.toml`
   This Preview config has no cron triggers and binds only to Preview D1.
5. The Preview Worker exposes a manual `POST /run` endpoint only when `ALLOW_MANUAL_RUN=true`; it requires the `X-Admin-Key` header. Use it to exercise discovery, generation, publication, and monthly issue assembly against Preview. The normal production Worker config does not enable this endpoint.
6. Verify the Preview database records, published Preview article, monthly issue, and editorial report. Also verify the public Preview site displays the article correctly.
7. Only after the Preview end-to-end test passes should production be considered. Production migration, merge, Pages deployment, Worker deployment, and cron activation are separate release actions and require explicit approval. Back up production D1 before any production migration. Do not use the Preview migration config for production.

Do not deploy the production Worker config `automation-worker/wrangler.toml` or apply migrations to `bharat-frontiers-db` as part of Preview testing.


**Operational limitation:** this first scheduler scans every category but publishes no more than one article per three-hour cycle. It is not a promise of one article per category per cycle. The trusted-domain allowlist and Google News RSS discovery may return no eligible stories; in that case it deliberately publishes nothing. The current daily report is stored in D1 and exposed to authenticated admins; it is not emailed or pushed as a notification.
