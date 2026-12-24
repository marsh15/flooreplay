# FloorReplay 2.0: order decisions you can replay

A merchandiser at a knit-garment exporter in Tiruppur gets an urgent order and has a few hours to say yes or no. The answer depends on fabric stock, trims, sewing capacity, overtime and whether the order needs a director's sign-off. The evidence lives in an ERP export, a trims sheet, a shift sheet and messages from the dyeing house. These sources disagree and go out of date, and some of the notes are in Tamil.

FloorReplay brings that evidence together, decides whether it can be trusted, does the arithmetic in the open, and recommends an outcome. When a QC claim conflicts with a stock figure, a workspace member can record how much of the lot is usable, as a new fact. A person records the final decision and a reason. Any past decision can be replayed exactly as it looked at the time it was made.

All data in the project is synthetic. No factory has used it, and no operational benefit is claimed. See [scope and limits](#scope-and-limits).

[Live demo](https://frontend-tau-khaki-26.vercel.app) · [Architecture](../ARCHITECTURE.md) · [Product scope](../PRODUCT.md) · [Release evidence](../RELEASE_STATUS.md)

## The core idea: evidence with two clocks

Every imported row becomes an immutable fact with two timestamps:

- `valid_from` is when the evidence was true, such as an ERP export's as-of time.
- `known_at` is when FloorReplay learned it. PostgreSQL stamps it from the database clock, and no HTTP path may set it.

A correction is a new fact that supersedes the old one. Triggers reject `UPDATE`, `DELETE` and `TRUNCATE` on the ledger tables, and a check constraint keeps `valid_from <= known_at`, so evidence can't be backdated.

This makes "what did we know at 11:00?" a query instead of an argument. The knowledge timeline in the demo scrubs one order through three moments:

| Knowledge time (IST) | What arrived | Evidence gate | Recommendation |
| --- | --- | --- | --- |
| 09:00 | ERP export: 4,000 m of navy fabric | READY | ACCEPT |
| 10:30 | Dyeing-house note: 1,200 m failed its shade check | CONFLICTING | NEEDS REVIEW |
| 12:30 | QA confirms 2,800 m usable | READY | ACCEPT |

## Replay is a pure function

```
(snapshot at cutoff, policy document, engine version) → decision + digest
```

The gate, policy and constraint modules import no database, clock or random source, and tests enforce that. The digest is a SHA-256 hash of canonical JSON, and Hypothesis property tests shuffle the fact order to show that the same inputs always produce the same digest.

The engine works in layers that stay separate:

1. **Evidence gate.** Returns READY, STALE, INCOMPLETE or CONFLICTING, each finding with its rule and fact IDs. Freshness is judged at the cutoff, never against the wall clock.
2. **Constraints.** Fabric per colour, safety stock, trims, sewing capacity, capped overtime and the approval threshold. Each returns PASS, FAIL or NOT_EVALUATED with the ordered arithmetic that produced it.
3. **Recommendation.** Auto-accept needs a READY gate, every constraint passing and an order under the approval threshold. Everything else becomes NEEDS_REVIEW. The engine never invents a split shipment.

## Changing policy safely

Thresholds such as the overtime cap or the safety-stock floor live in a versioned, digested policy document. The replay lab runs a candidate policy over a frozen suite of past cases and classifies each one as fixed, regressed, unchanged or not comparable. Adoption requires:

- the workspace owner role, read from the membership row,
- a complete stored run against the currently adopted policy, on an unchanged suite,
- a written acknowledgement for every regressed case.

The demo's candidate policy fixes one case and regresses another, so a visitor can see the trade-off before anyone adopts it.

## Where language models fit, and where they don't

An optional extraction pipeline (Anthropic, with an OpenAI adapter) can propose structured signals from notes in English, Tamil and Tanglish. It is a library with tests; no API route or command calls it yet. Deterministic checks verify each signal against the quoted source span, and anything that fails goes to a review queue. Replay imports no provider, and a test fails if any decision route calls one. A model can suggest evidence; it can never decide.

No model accuracy is claimed. A 100-note benchmark exists, but its labels are drafts that a Tamil speaker hasn't reviewed.

## Hard problems found along the way

These came from reviews and failing tests rather than up-front design:

- **Replaying a cutoff that was still settling.** A replay at "now" could miss rows from an import that was committing at the same moment. Cutoffs now have to clear a 120-second horizon and take a shared workspace knowledge lock, and writers hold an exclusive lock from the time they stamp `known_at` until they commit.
- **A recorded decision attached to the wrong replay.** If evidence changed between rendering and submitting, the human decision could land on a different evaluation. The workbench now submits the decision digest it displayed, and the API rejects a mismatch. A retried submission reuses its idempotency key and gets back the original record instead of a duplicate.
- **Saved links changing meaning after a policy was adopted.** Reopening an order after adoption replayed it under the new policy and hid the historical decision. Order links now carry the policy digest alongside the cutoff.
- **Timezones in the timeline.** Keyboard scrubbing broke when the PostgreSQL session wasn't in UTC. The backend now emits UTC, the UI shows IST, and the integration suite has passed with an `Asia/Kolkata` session timezone.
- **A delivery that never came.** Up to `decision-v2`, a fabric delivery due last month still counted as supply, and an order whose cutting date had passed could still be accepted, because nothing compared those dates with the decision day. `decision-v3` does. Fixing the old engine in place would have changed what stored decisions replay to, so the rules are versioned and the old ones still run.
- **A container health check that never passed.** `wget localhost` resolved to IPv6 while nginx listened on IPv4. The check now targets `127.0.0.1`.

## How it is built and verified

| Layer | Stack |
| --- | --- |
| Backend | Python 3.12, FastAPI, SQLAlchemy, Alembic, PostgreSQL 17 with append-only triggers |
| Frontend | React 19, TypeScript, Vite, TanStack Query, React Router, Tailwind |
| Contract | OpenAPI exported from FastAPI, with TypeScript bindings generated from it. CI fails on drift |
| Hosting | Vercel (frontend), Render (API), Neon (PostgreSQL) |

Every pull request and push to main runs the [release workflow](../.github/workflows/verify.yml): Ruff, mypy, ESLint, dependency audits, a fresh migration with idempotent seeding twice, about 1,500 backend unit, property, integration and HTTP tests, the acceptance and rollback-drill script tests, a check that the generated contracts and demo bundles match, and about 140 Playwright tests with axe accessibility scans. One Playwright spec drives the real API end to end: an anonymous visitor walks the demo, and a fresh owner records a decision and adopts a policy.

A separate script runs 25 hosted acceptance checks against the live deployment, including CORS and the anonymous write refusals. Dated receipts are kept in [`docs/evidence/`](evidence/).

## Scope and limits

- **Synthetic data only.** The demo factory is fictional, and the constraint list and default parameters come from a [draft discovery pack](v2/discovery.md), not practitioner interviews.
- **File imports only.** CSV exports, with no live ERP connector and no XLSX import.
- **No split shipments.** A material shortfall gives NEEDS_REVIEW with the arithmetic shown.
- **Single-instance rate limiting.** The anonymous replay limit lives in process memory.

## Earlier versions

FloorReplay started as a sewing-line shortfall investigation workbench (v1) and before that an operator-coverage tool. Both are still reachable under "Earlier versions" in the app and tagged in git (`incident-v1-final`, `coverage-v1`). The [v1 case study](v1/technical-case-study.md) covers that work.
