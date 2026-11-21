# Release status: FloorReplay 2.0 (order decisions)

Local completion check on 2026-11-22, starting from reviewed `main` commit `cc2eb97` (the v2 branch was already merged in `392abab`). The required local gates below passed against disposable PostgreSQL on port 5435; provider keys were empty. All data is synthetic. The earlier version's evidence is in [docs/v1/RELEASE_STATUS.md](docs/v1/RELEASE_STATUS.md).

The reproducible startup blocker was the frontend container healthcheck: `wget http://localhost/health` selected IPv6 and was refused, while nginx listened on IPv4. The check now uses `127.0.0.1`; the old probe fails and the replacement succeeds in the same container. The README now includes migration, seed, Chromium and fresh owner-sandbox prerequisites that its verification instructions previously omitted. No decision-engine or access-control code changed. This completes the synthetic local prototype scope; it is not production or factory acceptance. Nothing was pushed or deployed in this pass.

## Verified locally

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

The earlier independent read-only review of the backend changes found no access-control violation. It found five low-severity issues; three were fixed (anonymous replays are now limited to 120 a minute per client, order summaries use the same settled cutoff as the decision view, and seeding no longer fails on a clock earlier than the demo date). Two remain open and are listed below.

## What was not verified

- **Not deployed in this pass.** The last recorded hosted site ran the earlier version (commit `f5bab391`). On 2026-11-19 `https://flooreplay-api.onrender.com/api/v1/health/ready` answered 404 `Not Found`. On 2026-11-22 a read-only request timed out after 20 seconds with no response (curl exit 28, HTTP 000); hosted availability is unverified. Hosted infrastructure was not changed. There is no hosted acceptance receipt for 2.0, no authenticated hosted check and the production site has not been checked. GitHub Actions passed on the pushed branch (run 42947182911, 2026-11-11), covering the fresh migration and seed, `decision-cases-verify`, the backend tests, the generated-contract check and the full browser suite including the live spec. A deployment runs migrations and then seeds, so the demo appears on first start; take a database backup first (see [DEPLOY.md](DEPLOY.md)).
- **No practitioner validation.** No interview is recorded. The constraint list and default parameters are drafts ([discovery notes](docs/v2/discovery.md)).
- **No model accuracy.** The 100-note English, Tamil and Tanglish corpus (`backend/evaluation/note-benchmark-v1/`) holds unreviewed draft labels, and no model has been scored against it. Extraction is not reachable from the web app. A Tamil speaker must review the labels before any comparison is meaningful.
- **No load or abuse testing.** The anonymous replay limit lives in process memory, so it resets on restart and does not span instances.

## Known limits

- Material fabric or trims shortfalls give NEEDS_REVIEW; split shipments are not proposed.
- The public demo is read-only. Recording a decision or adopting a policy needs a private workspace: `python -m flooreplay decisions-demo --owner <username>` loads the demo into one. Loading runs outside HTTP on purpose, because authoring `known_at` is refused on every request path.
- Review items do not carry the original note text, only the quoted evidence and its character range.
- Posting the same decision twice records it twice; the latest record is final.
- A stored evaluation's replay key does not include coverage. Evaluations stored before 2.0 started loading stock-export coverage may report a digest mismatch when reconstructed.
- An order's timeline shows at most 500 facts.
- The live browser spec's signed-in half adopts a policy, which a workspace can do once, so it needs a freshly loaded sandbox (CI provides one).

## Next steps that need a person

1. Review the local completion commit before any future publishing; the original v2 branch is already merged.
2. Review the Tamil gold labels, or leave the benchmark out of any claim.
3. Back up the production database, deploy, and run `scripts/hosted_acceptance.py` with an owner login; commit the dated receipt to `docs/evidence/`.
4. Hold at least two practitioner conversations before presenting the defaults as anything but drafts.
