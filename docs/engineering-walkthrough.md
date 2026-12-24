# Engineering walkthrough

This guide follows one decision through the code so that another engineer can change it safely. [ARCHITECTURE.md](../ARCHITECTURE.md) lists the modules and guarantees; [the case study](technical-case-study.md) explains why the project exists. Paths below are relative to `backend/src/flooreplay/` unless they start with `frontend/`.

## 1. How it starts

On the hosted API and in Compose, three commands run in order: `alembic upgrade head`, `python -m flooreplay seed`, then `uvicorn flooreplay.api:app`. The seed is idempotent, so a restart adds nothing.

- `config.py` reads `FLOORREPLAY_*` variables, or `backend/.env`, once at import. `db.py` creates one engine and the `session_scope()` helper that commits or rolls back.
- `api.py` builds the app: request logging, CORS, the origin check in `http_security.py`, the error handlers, then the routes. The version 2 routes are installed by `decisions_api.py`, `decisions_imports_api.py` and `decisions_review_api.py`.
- `/api/v1/health/live` only says the process is up. `/api/v1/health/ready` also checks the database and its schema revision.
- The frontend starts in `frontend/src/main.tsx`. Pages load on demand, and `frontend/src/lib/decisions.ts` is the only module that calls the decisions API.

## 2. The main workflow: should we accept POLO-221?

The synthetic order is for 5,000 polo shirts, 3,000 navy and 2,000 of a second colour, shipping on 20 November 2026.

### Import

1. `POST /api/v1/decisions/imports/preview` runs `imports.preview_import`. The caller states the column mapping, units, timezone and as-of time; the code never guesses them. The answer is a list of facts, row problems and a `preview_digest`. Nothing is stored.
2. `POST /api/v1/decisions/imports/publish` runs `publish.publish_import`. It previews the file again and refuses if the digest changed. Then it stores the raw bytes and appends the facts in one transaction.
3. `service.append_facts` takes the workspace's knowledge lock, reads the database clock, stamps one `known_at` for the batch, checks corrections and inserts.

### Replay

`GET /api/v1/decisions/orders/POLO-221` (`views.decision_view`) replays without storing. `service.evaluate_order` stores the result when a person records a decision. Both take these steps:

1. `service.replay_evidence` loads the facts that can affect this order: its request, bill of materials, fabric quality, trims, eligible lines and sewing days.
2. `snapshot.snapshot_at` keeps facts with `known_at <= cutoff` and drops those superseded by another visible fact.
3. `replay.replay` narrows stock to the latest complete export, then calls the three layers in order:
   - `gate.evaluate_gate` judges the evidence. The worst finding wins: READY, STALE, INCOMPLETE, CONFLICTING.
   - `constraints.evaluate_constraints` does the arithmetic and keeps each step.
   - `recommend.recommend` turns both into an outcome.
4. The body is written as canonical JSON and hashed. That is the decision digest.

The demo gives these answers under the default policy:

| Cutoff (IST, 22 October) | Gate | Navy fabric | Outcome |
| --- | --- | --- | --- |
| 09:00 | READY | 4,000 m free, 1,953 m required | ACCEPT |
| 10:30 | CONFLICTING: the dyeing house reports 1,200 m failed its shade check | 2,800 m free if the claim holds, 1,953 m required | NEEDS_REVIEW, because of the gate |
| 12:30 | READY: QA settled the lot at 2,800 m usable | 2,800 m free, 1,953 m required | ACCEPT |

The requirement is 3,000 pieces × 0.62 m × 1.05 wastage. Sewing needs 5,000 × 12.5 minutes ÷ 0.55 efficiency = 113,636 minutes, and four lines over 14 working days have 168,000.

### Record

`POST /api/v1/decisions/orders/{order_id}/records` carries the digest the person was looking at. If the replay no longer gives that digest, the request is refused. `service.record_decision` needs a reason, marks an answer that differs from the recommendation as an override, and returns the first record when the same submission key is sent again.

## 3. Where the business rules live

| Question | File |
| --- | --- |
| Which numbers can a policy change? | `decisions/policy.py`, `PolicyDocument` |
| Is this evidence fresh, complete and consistent? | `decisions/gate.py`, `_Gate` |
| How is each constraint calculated? | `decisions/constraints.py`, `_Evaluator` |
| When is an order accepted? | `decisions/recommend.py` |
| What does a CSV row mean? | `decisions/imports.py` |
| Which rules did an old decision use? | `decisions/policy.py`, `STOCK_EXPORT_ENGINES` and `DATED_SUPPLY_ENGINES` |

These modules, apart from `imports.py`, take facts and return values. They do not read the database or the clock.

## 4. Persistence

- **Facts** (`facts` in `decisions/models.py`) hold a kind, an entity key such as `lot:L-221`, a JSON payload and two times. `valid_from` is when it was true; `known_at` is when the system learned it. A correction is a new row with `supersedes_id`.
- **Append-only.** Triggers from `alembic/versions/20261021_decisions_facts.py` reject UPDATE, DELETE and TRUNCATE. A database owner could still drop the triggers, so they protect against application bugs, not against an administrator.
- **Evaluations** store the policy, engine version, digests and full result. `service.reconstruct` replays one from its facts and reports whether the digests still match.
- **Settling.** A transaction can stamp `known_at` and commit a moment later. A replay of "now" could miss it. Writers therefore hold an exclusive advisory lock from the stamp to the commit, and a stored replay needs a cutoff at least 120 seconds old and a shared hold on the same lock (`service.is_settled`).

## 5. How failures are handled

| Failure | Behaviour |
| --- | --- |
| Value missing or in the wrong unit | The gate is INCOMPLETE or the constraint is NOT_EVALUATED. Unknown is never treated as zero |
| Two sources disagree | CONFLICTING until a member records how much of the lot is usable, in `decisions/resolutions.py` |
| Bad request | `ServiceError` becomes `{code, message}` with a 4xx status. Text the database cannot store gives 422 |
| Lost response, retried click | Import and record requests carry a key; a repeat returns the first result |
| Two people act at once | Advisory locks and unique constraints. The loser gets the stored row or a 409 |
| Database unavailable | Readiness answers 503. The page keeps its controls and offers a retry |
| Unknown exception | Logged with a request ID; the client gets a generic 500 |

## 6. Why it is built this way

| Decision | Alternative | Reason |
| --- | --- | --- |
| Facts with two clocks | Update rows and keep an audit log | "What did we know at 11:00?" becomes a query. The cost is more rows and more careful reads |
| Pure replay | SQL that computes the answer | The rules can be tested without a database, and an old answer can be reproduced |
| Versioned engines | Fix rules in place | A fix would silently change what a stored decision replays to |
| Gate before arithmetic | One score | A confident number from stale evidence is the failure this product exists to prevent |
| Missing input gives NEEDS_REVIEW | Fill in a default | The person deciding should see what is missing |
| PostgreSQL advisory locks | A queue or serializable isolation | One lock per workspace is easy to reason about. It limits a workspace to one fact write at a time |
| CSV with an explicit mapping | Guess columns and dates | 03/04 is a different date in different factories |

## 7. Changing it safely

**A parameter's value.** Store a candidate with `POST /api/v1/decisions/policies` (the web app has no form for this), then compare it in the replay lab. No code changes.

**What the engine returns.** Any change to a finding, a step or an outcome changes digests:

1. Add an engine version in `policy.py` and a set naming the engines that use the new rule. Keep the older ones registered in `PREDICATES_BY_ENGINE`.
2. Branch on that set in `gate.py`, `constraints.py` or `replay.py`.
3. Run `tests/decisions/test_dated_supply.py`. `test_stored_decisions_of_earlier_engines_keep_their_digests` must pass unchanged.
4. Record the change in [the changelog](v2/changelog.md) with who decided it.

**A new source.** Add a `SourceProfile`, its row parser in `imports.py` and its freshness limit in the policy. If it creates a new fact kind, add the payload schema in `facts.py` and load it in `service.load_order_evidence`; a fact that is not loaded cannot affect a replay.

**An HTTP shape.** Run `make generate-api`. CI fails if `openapi.json` or `generated-api.ts` differs.

**A table.** Add a migration. Give a new ledger table the same triggers.

## 8. Limits

- No factory has used this. The data and default thresholds are synthetic, and no practitioner has confirmed the rules.
- Each order is judged alone. Accepting one does not reserve fabric or line time; the next export must show it.
- Sizes, split shipments and alternative schedules are not modelled.
- The anonymous replay limit lives in one process. A second API instance would double it. The sign-in limit is in the database.
- The review screen can reject or assign a note item and confirm that a field was not stated. Confirming or correcting a value is API-only.
- A supplier quality result repeated with a different quantity counts as a second claim until a reviewer settles the lot.

## 9. What changed on 23 December 2026

An audit of the whole repository found that the engine could accept an order on supply that would not arrive. The main changes:

| Change | Why it was needed |
| --- | --- |
| Overdue deliveries no longer count as supply | A delivery due last month was still added to available fabric |
| Counted deliveries, allocations and commitments must be fresh | Their age was never checked |
| A cutting date in the past is not evaluated | The order could be accepted after its ship date |
| Allocations and line commitments omitted from a newer export are released, and an order's allocation is totalled over its lots | Free fabric and line time were wrong in both directions |
| Corrected quality claims count; repeated ones count once | A correction made the whole lot usable, and a repeat was deducted twice |
| Requests with unstorable text, bad import rows or oversized review packets answer 422 | They answered 500 or 503 |
| Recovery states, focus return and phone layout in the web app | A failed request could leave a page with no way forward |

The first four rows and the corrected-claim rule needed `decision-v3`, except the lot total, which is an import rule. [The changelog](v2/changelog.md) has the details.

## 10. Troubleshooting

| Symptom | Check |
| --- | --- |
| A published import does not change the answer | The cutoff must pass the import's `known_at` plus 120 seconds. The publish message shows the time |
| `CUTOFF_NOT_SETTLED` | The cutoff is under 120 seconds old, or an import is still committing. Try again |
| `ENGINE_RETIRED` | The page shows an evaluation from an older engine. Replay with the current one, then record |
| The gate is STALE for a fresh file | Freshness uses the as-of time you declared, not the upload time |
| Port already in use | Set `FLOORREPLAY_DB_PORT`, `FLOORREPLAY_API_PORT` or `FLOORREPLAY_FRONTEND_PORT` for Compose, or `FLOORREPLAY_TEST_DB_PORT` for the test database |
| Tests refuse to start | The database name must end in `_test` |
| Browser specs fail at sign-in | Ten sign-ins per 15 minutes are allowed per address. Wait, or restart with a fresh test database |
