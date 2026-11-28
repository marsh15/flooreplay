# Release status: FloorReplay 2.0 (order decisions)

## 2026-11-27 review and follow-up

GitHub's release workflow passed on `main` at `9debe98`, including migration, seed, backend tests, browser tests, and generated contracts. Vercel served the production frontend from that same commit. [GitHub Actions run](https://github.com/marsh15/flooreplay/actions/runs/45924162205) · [Hosted frontend](https://frontend-tau-khaki-26.vercel.app)

The review found that reopening a saved order after policy adoption used the newly adopted policy and hid the historical decision. Order links now carry the policy digest alongside the cutoff. The workbench can also replay that cutoff with the adopted policy. The backend and live browser regressions cover reopening the order after adoption.

Render marked the API deployment of `9debe98` as failed. The readiness and liveness probes timed out after 55 seconds. A later IPv4 liveness probe completed DNS, TCP and TLS negotiation but received no HTTP response within 55 seconds. The hosted release still needs a verified API deployment and a hosted acceptance receipt. [Render deployment](https://dashboard.render.com/web/srv-daugqs8jo6nc738cb2eg/deploys/dep-dc4e0ajbc2fs739m6big) · [Render readiness probe](https://flooreplay-api.onrender.com/api/v1/health/ready)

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

## Remaining release validation

- **Hosted API acceptance is pending.** Confirm that the deployed API is ready on the intended commit, then run the hosted checks with owner and reviewer test accounts. A deployment runs migrations and seeds the demo. Verify a database backup before deploying. [Deployment runbook](DEPLOY.md)
- **No practitioner validation.** No interview is recorded. The constraint list and default parameters are drafts ([discovery notes](docs/v2/discovery.md)).
- **No model accuracy.** The 100-note English, Tamil and Tanglish corpus (`backend/evaluation/note-benchmark-v1/`) holds unreviewed draft labels, and no model has been scored against it. Extraction is not reachable from the web app. A Tamil speaker must review the labels before any comparison is meaningful.
- **No load or abuse testing.** The anonymous replay limit lives in process memory, so it resets on restart and does not span instances.

## Known limits

- Material fabric or trims shortfalls give NEEDS_REVIEW; split shipments are not proposed.
- The public demo is read-only. Recording a decision or adopting a policy needs a private workspace: `python -m flooreplay decisions-demo --owner <username>` loads the demo into one. Loading runs outside HTTP on purpose, because authoring `known_at` is refused on every request path.
- Review items do not carry the original note text, only the quoted evidence and its character range.
- API submissions without an idempotency key keep the original append behavior. Workbench retries use a submission key. A deliberate new submission appends a separate record.
- An order's timeline shows at most 500 facts.
- The live browser spec's signed-in half adopts a policy, which a workspace can do once, so it needs a freshly loaded sandbox (CI provides one).

## Next steps that need a person

1. Review the Tamil gold labels before using the benchmark to make claims.
2. Verify a production database backup, confirm the API deployment and run `scripts/hosted_acceptance.py` with owner and reviewer credentials. Record the dated receipt in `docs/evidence/`.
3. Hold at least two practitioner conversations before presenting the default policy as validated.
