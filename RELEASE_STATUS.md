# Release status: FloorReplay 2.0 (order decisions)

## 2026-12-23 completion audit

An audit of the backend, imports, web app and documentation, merged in PR #17 from a branch of `main` at `7c063b3`. The hosted API applies the new rules only once it runs a build that includes that merge, which has not been checked.

- **Engine.** `decision-v3` stops counting overdue deliveries, checks the age of the supply it counts, does not evaluate a schedule whose cutting date has passed, releases allocations and line commitments that a newer export omits, and counts corrected quality claims. `decision-v1` and `decision-v2` still replay to the same digests.
- **Imports.** An order's allocation is totalled over its lots. A repeated supplier quality result is recorded once.
- **Errors.** Text the database cannot store, malformed import values and oversized review packets answer 422. Concurrent version 1 imports and forks no longer collide.
- **Web app.** Failed reads offer a retry, focus returns after a drawer closes, old advice is marked, and long labels fit a phone screen.

The owner confirmed the new rules on 2026-12-24. [Changelog](docs/v2/changelog.md) · [What changed and why](docs/engineering-walkthrough.md)

Three independent reviews of the change found one wrong acceptance, in the new allocation total, and 22 smaller points. All were fixed, except one that no current code path can reach, which is documented in the code.

Verified on the final code, on one machine with throwaway databases and no provider calls:

- 1,488 backend tests and 140 browser tests passed. The browser run used a real API and a fresh owner sandbox, and the API returned no server errors.
- 17 script tests, Ruff, mypy, ESLint, the production build and both dependency audits passed.
- A fresh migration, two seeds and an upgrade of a database seeded by `7c063b3` passed. The upgraded database reproduced all 12 stored evaluations.
- 818 `decision-v1` and `decision-v2` digests were the same before and after.
- Publishing 10,000 stock rows took 18 seconds on a busy laptop.

Not verified: the Docker images were not rebuilt (their files did not change), and nothing was checked on the hosted service.

## 2026-12-13 handover check

`main` at `183ddf4` was clean, with no open pull requests or issues. Release verification passed, and the hosted API reported build `e9825e1` (the later commit changed documentation only). The Python audit found no advisories. The frontend audit still reports the low-severity `minimatch` advisory in development tooling; its fix (11.0.10) was published on 30 November and was left for a later update.

The keep-awake workflow did not keep the API warm. Its schedule asks for a ping every 10 minutes, but from 3 to 12 December GitHub ran it one to four times a day, and the readiness check took 77 seconds on a cold start. The December 2 note that the workflow pings every 10 minutes describes its schedule, not its runs. [DEPLOY.md](DEPLOY.md) now names an external uptime monitor on the liveness route as the reliable option, and the workflow remains as a backup.

The version 1 interview protocol, recovery drill and operations monitoring notes moved from `docs/` to `docs/v1/`, beside the other version 1 documents that link to them.

## 2026-12-10 final hosted acceptance

[PR #10](https://github.com/marsh15/flooreplay/pull/10) merged the export guard, the timeline spec fix and the December 8 verification record as `e9825e1`. CI passed on the first run. After Render reported build `e9825e1`, the public demo passed all 25 hosted acceptance checks with no paid calls. [Receipt](docs/evidence/hosted-public-2026-12-10.json)

## 2026-12-08 finalization verification

The public demo passed all 25 acceptance checks on hosted build `7fb98df`. The locally built frontend and its isolated API passed the same 25 checks. The private browser flow recorded a decision, adopted a policy with its acknowledgement, and reopened the historical decision. Authenticated production acceptance remains outside the public demo scope.

The release bundle exporter now requires a test database name and rejects recorded provider evaluation runs. The six public bundles, OpenAPI schema, and TypeScript bindings reproduced byte for byte. A fresh PostgreSQL 17 migration, idempotent seed, upgrade from `20261126_decision_replay_keys`, and backup restore all passed. The prior-revision upgrade and restore preserved the seeded records.

All 118 browser cases passed across the full run and a single-worker recheck. The first run passed 115 and timed out in three cases. The recheck passed all three against the built frontend, with a fresh private owner sandbox. The live timeline test now verifies the slider value after each keyboard move before continuing.

The full backend run passed 1,377 cases and reported two PostgreSQL disk-full errors. Both affected cases passed on recheck, along with the saved bundle timezone test and two new tests for rejecting unsafe exports. All 17 release script tests passed.

The Compose build succeeded on retry after the host recovered disk space. PostgreSQL, FastAPI, and nginx became healthy. The running stack passed all 25 public checks and all 10 deployment smoke checks, including acceptance of the configured CORS origin and rejection of a separate origin. An API restart retained all 212 facts, six evaluations, and one regression run. The 390-pixel live workflow produced zero console or API errors, and the offline browser suite recorded zero axe violations across 20 desktop and mobile views.

The dependency audit reported no Python advisories and one low-severity frontend advisory for minimatch in the TypeScript ESLint dependency tree. The high-severity audit threshold passed.

## 2026-12-02 portfolio release

[PR #9](https://github.com/marsh15/flooreplay/pull/9) finished the release, merged as `7fb98df`. CI on `07efb44` had failed only because the rollback-drill tests resolve an earlier commit that a shallow checkout lacks. CI now fetches full history, and the PR's release workflow passed in full. On `main` the same commit failed twice in the live timeline spec (`decisions-live.spec.ts:44`: after `ArrowRight` the cutoff stayed at 09:00) and passed on the third attempt. The spec passes locally, including under two workers, so it is recorded as an intermittent CI-only flake. [PR verification run](https://github.com/marsh15/flooreplay/actions/runs/46801473965) · [main run](https://github.com/marsh15/flooreplay/actions/runs/46802349642)

- **Cold start.** The free Render API took over 60 seconds to wake, longer than the frontend's read timeout and single retry. The hosted build now tells the visitor the demo server is starting and retries reads while it wakes. A scheduled workflow pings the API every 10 minutes.
- **Dependencies.** react-router 7.18.7 and cross-spawn 7.1.2 clear the high and critical `pnpm audit` advisories.
- **Documentation.** Adds a v2 [technical case study](docs/technical-case-study.md) and a walkthrough recorded from the public demo, moves the earlier versions' guides under `docs/v1/`, and adds an MIT license.

Render and Vercel deployed `7fb98df`. All 25 public hosted acceptance checks passed against it, and the production frontend serves the cold-start notice. [Public acceptance receipt](docs/evidence/hosted-public-2026-12-02.json)

## 2026-11-28 hosted public verification

GitHub's release workflow passed on `main` at `6522964`. Render and Vercel deployed that commit, and API readiness reported schema revision `20261126_decision_replay_keys`. [GitHub Actions run](https://github.com/marsh15/flooreplay/actions/runs/46098075275) · [Render deployment](https://dashboard.render.com/web/srv-daugqs8jo6nc738cb2eg/deploys/dep-dc53nk0473hc73aauq20)

All 25 public hosted acceptance checks passed. The live browser test also confirmed that an anonymous visitor could open POLO-221, scrub through its knowledge timeline, inspect a fact and open the replay lab. The CORS smoke check accepted the Vercel origin and rejected the test origin. [Public acceptance receipt](docs/evidence/hosted-public-2026-11-28.json) · [Hosted demo](https://frontend-tau-khaki-26.vercel.app)

Production owner and reviewer access, private workspace isolation and hosted restart persistence still need authenticated acceptance. The private owner workflow passed in the release browser suite against its disposable database.

## 2026-11-27 review and follow-up

GitHub's release workflow passed on `main` at `9debe98`, including migration, seed, backend tests, browser tests, and generated contracts. Vercel served the production frontend from that same commit. [GitHub Actions run](https://github.com/marsh15/flooreplay/actions/runs/45924162205) · [Hosted frontend](https://frontend-tau-khaki-26.vercel.app)

The review found that reopening a saved order after policy adoption used the newly adopted policy and hid the historical decision. Order links now carry the policy digest alongside the cutoff. The workbench can also replay that cutoff with the adopted policy. The backend and live browser regressions cover reopening the order after adoption.

Render marked the API deployment of `9debe98` as failed. Its readiness and liveness probes timed out after 55 seconds. The next deployment restored readiness on 2026-11-28. [Failed Render deployment](https://dashboard.render.com/web/srv-daugqs8jo6nc738cb2eg/deploys/dep-dc4e0ajbc2fs739m6big)

## 2026-11-26 completion update

The order workbench now records against the decision digest it displays. An interrupted submission can reuse its key and retrieve the original record. Workbench links retain the saved cutoff and policy, public demo recording controls are hidden, and opening a later timeline fact moves to when that fact became known.

Historical evaluations retain their original stock coverage and human records. A new replay waits for the full stock export to become visible before using its coverage. Timeline times are emitted in UTC so keyboard scrubbing works with non-UTC PostgreSQL sessions.

Fresh migration and idempotent seeding passed with synthetic data on PostgreSQL 17. A separate upgrade from the previous Alembic revision preserved an existing evaluation and its linked human decision. The dependency audits reported no known vulnerabilities after updating TypeScript ESLint. All 25 public acceptance checks passed against the local API and frontend, including both documented POLO-221 outcomes, its timeline and the regression run.

| Check | Result |
| --- | --- |
| Backend integration and property tests | 1,370 passed on PostgreSQL 17 with an Asia/Kolkata session timezone |
| Playwright | 116 passed with two workers, including the anonymous demo and a fresh private owner workspace |
| Acceptance and rollback script unit tests | 17 passed |
| Static checks | Ruff, mypy, ESLint and the Vercel-mode production build passed |
| Generated artifacts | OpenAPI, TypeScript API bindings and the saved demo bundles match the checked-in versions |
| Synthetic evaluations | Both dataset checks passed, including all nine order decision cases |
| Docker Compose | The full stack became healthy and passed all 25 public checks. The final frontend image was verified against the same API and database containers |

The final Playwright run used a 45-second server budget for the archived coverage comparison. The first run hit the default 30-second deadline after 26 of 32 cases. The archived comparison and all other browser tests passed in the final run.

The repeat full Compose rebuild exhausted local Docker disk space while exporting its images. Rebuilding the final frontend alone and reusing the previously verified API image succeeded. The restarted Compose stack passed all 25 public checks again.

## 2026-11-22 baseline

Local completion check on 2026-11-22, starting from reviewed `main` commit `cc2eb97` (the v2 branch was already merged in `392abab`). The required local gates below passed against disposable PostgreSQL on port 5435; provider keys were empty. All data is synthetic. The earlier version's evidence is in [docs/v1/RELEASE_STATUS.md](docs/v1/RELEASE_STATUS.md).

The reproducible startup blocker was the frontend container healthcheck: `wget http://localhost/health` selected IPv6 and was refused, while nginx listened on IPv4. The check now uses `127.0.0.1`; the old probe fails and the replacement succeeds in the same container. The README now includes migration, seed, Chromium and fresh owner-sandbox prerequisites that its verification instructions previously omitted. No decision-engine or access-control code changed. This completes the synthetic local prototype scope; it is not production or factory acceptance. Nothing was pushed or deployed in this pass.

### Verification on 2026-11-22

| Check | Result |
| --- | --- |
| Backend tests (`pytest`) | 1,368 collected, all pass; 995 of them in `tests/decisions` |
| Acceptance-script credential-boundary tests (`unittest`) | 8 pass |
| Backend lint (`ruff`) and types (`mypy`, 83 source files) | Clean |
| `dataset-verify` (v1 dataset) | PASSED |
| `decision-cases-verify` (9 synthetic cases: labels, engine and declared comparison agree) | PASSED |
| Seeding twice | The second run creates nothing (all six demo counters are 0) |
| Generated contract (`export-openapi`, `generate:api`) | No drift on 2026-11-11; not rerun in this configuration/documentation-only pass |
| Frontend lint, type check and production build | Clean |
| Browser suite (`make e2e`, 116 tests, 4 workers) | 116 pass, no skips, including the real-API private owner journey |
| Order decision browser specs (workbench, timeline, lab, review, imports, transport, live) | Pass; the specs run an accessibility scan on the pages they open |
| Live spec against the real API and the seeded demo | Passes, including one sign-in, a recorded decision and an owner adopting a policy in a private workspace |
| Docker Compose (`up --build --wait`, configuration validation) | API, database and frontend healthy; public demo journey exercised on port 5174 |
| Anonymous writes against the Compose API | Decision recording, policy creation, regression runs and adoption all return 401 `SIGN_IN_REQUIRED` |
| `uv audit --frozen` (2026-11-11; not repeated) | No known vulnerabilities in 64 packages |
| `pnpm audit --audit-level high` (2026-11-11; not repeated) | Passed. One moderate advisory remained (minimatch, reached only through `typescript-eslint` in development tooling) |

The three v1 browser failures recorded on 2026-11-11 (`incident-csv-mapping-live`, `incident-workflow-live`, `ledger-features`) did not recur in this complete four-worker run. Their test code was unchanged.

The Compose journey opened POLO-221 from the order list at the seeded demo cutoff: READY/ACCEPT, with NAVY requirement 1,953 m, usable stock 2,800 m and margin 847 m. Fact details exposed the source, valid time and knowledge time. Keyboard scrubbing showed READY at 09:00, CONFLICTING when the 10:30 note arrived, and READY at the 12:30 QA resolution; the explicit documented 11:00 cutoff was also checked and was CONFLICTING. POLO-222 showed capped overtime, POLO-223 a fabric shortfall needing review, POLO-224 stale trims, and POLO-225 the approval limit. The lab loaded all nine stored comparisons, including one FIXED, one REGRESSION and the unchanged failing split-shipment case. Anonymous adoption remained disabled. The private live browser test preserved the written final-decision reason and exercised acknowledged owner adoption; backend adoption tests also passed, including rejection of reviewers with complete acknowledgements.

The earlier independent review verified that anonymous replays are limited to 120 a minute per client, order summaries use the same settled cutoff as the decision view, and seeding works on a clock earlier than the demo date. The open items from that review were duplicate submissions and historical coverage reconstruction.

## Scope decisions

FloorReplay 2.0 is complete as a synthetic-data portfolio release. These are deliberate boundaries, not unfinished work:

- **Hosted acceptance covers the public demo.** The private owner flow (sign-in, recording a decision, adopting a policy) is verified in CI on every pull request and push to main against a disposable database. Running it against production would need dedicated production test accounts. [Deployment runbook](DEPLOY.md)
- **Policy defaults are illustrative.** No practitioner interview took place. The constraint list and default parameters come from the [draft discovery pack](docs/v2/discovery.md) and should be validated before real use.
- **Note extraction claims no accuracy.** The 100-note English, Tamil and Tanglish corpus (`backend/evaluation/note-benchmark-v1/`) has unreviewed draft labels, and no model has been scored against it. Extraction is not reachable from the web app. A Tamil speaker would need to review the labels before any comparison means anything.
- **No load or abuse testing.** The anonymous replay limit lives in process memory, so it resets on restart and does not span instances.

## Known limits

- Material fabric or trims shortfalls give NEEDS_REVIEW; split shipments are not proposed.
- The public demo is read-only. Recording a decision or adopting a policy needs a private workspace: `python -m flooreplay decisions-demo --owner <username>` loads the demo into one. Loading runs outside HTTP on purpose, because authoring `known_at` is refused on every request path.
- Review items do not carry the original note text, only the quoted evidence and its character range.
- API submissions without an idempotency key keep the original append behavior. Workbench retries use a submission key. A deliberate new submission appends a separate record.
- An order's timeline shows at most 500 facts.
- The review screen can reject or assign a note item and confirm that a field was not stated. Confirming or correcting a value is API-only.
- The order list says when any newer evidence or policy exists. It does not work out whether that changes the advice; opening the order does.
- A supplier result repeated for the same delivery with a different quantity is a second claim, and both are deducted until a reviewer settles the lot. Stock is understated, not overstated.
- The live browser spec's signed-in half adopts a policy, which a workspace can do once, so it needs a freshly loaded sandbox (CI provides one).

## Before any real-world use

1. Hold practitioner conversations and record any changes in [docs/v2/changelog.md](docs/v2/changelog.md) before treating the default policy as validated.
2. Have a Tamil speaker review the benchmark labels before making extraction claims.
3. Run `scripts/hosted_acceptance.py` with production owner and reviewer credentials after verifying a database backup, and record the receipt in `docs/evidence/`.
