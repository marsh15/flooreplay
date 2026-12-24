# FloorReplay 2.0

[![Release verification](https://github.com/marsh15/flooreplay/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/marsh15/flooreplay/actions/workflows/verify.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

FloorReplay helps knit-garment exporters in Tiruppur and Coimbatore decide whether to accept an urgent order. It reconstructs what was known at a chosen time, shows the evidence and arithmetic behind each check, and records the merchandiser’s final outcome and reason.

[Open the public demo](https://frontend-tau-khaki-26.vercel.app) · [Technical case study](docs/technical-case-study.md) · [Engineering walkthrough](docs/engineering-walkthrough.md) · [Run locally](#run-locally) · [Verify the project](#verification) · [Release evidence](RELEASE_STATUS.md)

![Walkthrough: the POLO-221 order decision, its knowledge timeline moving from READY to CONFLICTING and back, a fact's provenance, and the replay lab.](docs/demo/walkthrough.gif)

The demo uses a fictional factory and synthetic data, and the default policy values are illustrative. The hosted demo runs on a free plan, so the first visit after a quiet spell can take about a minute while the API wakes. [Release status](RELEASE_STATUS.md)

## Try the demo

1. Open **Order decisions → POLO-221**. The evidence is READY and the engine recommends ACCEPT. Open a fact from a constraint card to see its source, when it was true, when it became known, and any correction history.
2. Open **Knowledge timeline**. At 11:00 IST the ERP reports 4,000 m and a dyeing-house note says 1,200 m failed its shade check. The gate is CONFLICTING. At 12:30 QA records 2,800 m usable and the gate returns to READY.
3. Compare POLO-222 for capped overtime, POLO-223 for a fabric shortfall, POLO-224 for stale trims data, and POLO-225 for an approval limit.
4. Open **Replay lab**. The demo compares a candidate policy across nine frozen cases. The candidate fixes one case and introduces one regression. Adoption requires a complete stored run against the active policy and a written acknowledgement for each regression.

The public demo is read-only. Use an owner account and a private workspace to publish imports, record decisions, or adopt a policy.

## Architecture

![FloorReplay architecture showing the React app, workspace-scoped FastAPI, PostgreSQL and the order decision modules.](docs/diagrams/order-decisions-architecture.svg)

[Editable Excalidraw diagram](docs/diagrams/order-decisions-architecture.excalidraw) · [Architecture and data guarantees](ARCHITECTURE.md)

- **Intake.** CSV preview validates the column mapping, units, dates and stock coverage. Publishing stores the source file and append-only facts. `valid_from` records when the evidence was true. PostgreSQL stamps `known_at` when the application learns it.
- **Replay.** FastAPI selects the evidence known at the cutoff. The engine evaluates the evidence gate and the fabric, safety stock, trims, sewing capacity, overtime and approval constraints under a versioned policy. The same inputs produce the same decision digest.
- **History.** Saved links open the original evaluation and its human decisions. The timeline supports earlier pages, and the order list shows order fields from the same cutoff as its displayed outcome.
- **Review.** A person records the outcome and reason against the displayed replay. The replay lab compares policies on frozen cases and a workspace owner can adopt the candidate after reviewing regressions. A workspace member can settle a lot and QC conflict by stating the usable quantity, and the review queue lists orders still awaiting a final decision.
- **Note extraction.** Optional server-side providers propose structured signals from English, Tamil and Tanglish notes. Deterministic checks validate the signals and queue failures for review. The web app does not invoke v2 extraction, and order replay runs without a model.

## Repository layout

| Path | What it contains |
| --- | --- |
| [`frontend/src/pages/decisions/`](frontend/src/pages/decisions/) | Order workbench, timeline, replay lab, review queue and CSV intake |
| [`frontend/src/lib/`](frontend/src/lib/) | HTTP transport, decisions client and generated API bindings |
| [`backend/src/flooreplay/`](backend/src/flooreplay/) | FastAPI entry point, workspace access, decision routes and earlier workflows |
| [`backend/src/flooreplay/decisions/`](backend/src/flooreplay/decisions/) | Deterministic engine, fact ledger, import and review services, and synthetic demo |
| [`backend/alembic/`](backend/alembic/) | PostgreSQL schema, constraints and append-only triggers |
| [`backend/tests/`](backend/tests/) and [`frontend/e2e/`](frontend/e2e/) | Unit, property, API, integration and Playwright tests |
| [`scripts/`](scripts/) and [`.github/workflows/`](.github/workflows/) | Hosted acceptance, recovery drills and CI |

## Run locally

With Docker Compose, start PostgreSQL, FastAPI and the frontend. Startup migrates the schema and seeds the synthetic workspaces.

```sh
docker compose up --build --wait
```

Open the [app on port 5174](http://localhost:5174) or the [API docs on port 8001](http://localhost:8001/docs). PostgreSQL binds to loopback on port 5434.

To try private writes locally, create an owner account with a prompted password and load the demo into its private workspace. Sign in and select that workspace in the app.

```sh
docker compose exec api python -m flooreplay account-create owner --role owner
docker compose exec api python -m flooreplay decisions-demo --owner owner
```

### Develop without application containers

Use Python 3.12+, uv, Node 22.12+, pnpm 10.30.0 and a PostgreSQL database with pgvector. Copy the environment template and set `FLOORREPLAY_DATABASE_URL` for your database; to use the Compose one, run `docker compose up db --wait` and see the comment in the template. The provider keys are optional and belong on the backend.

```sh
(cd backend && { [ -f .env ] || cp .env.example .env; } && uv sync --frozen)
(cd frontend && pnpm install --frozen-lockfile --ignore-scripts)
make migrate seed
make backend-dev
```

In a second shell, run `make frontend-dev` and open the [Vite app on port 5173](http://localhost:5173). Vite proxies `/api` to FastAPI on port 8000.

## Verification

Install the dependencies above and start the disposable test database. The test database name must end in `_test`. Leave provider keys empty for these checks.

```sh
make test-db
export FLOORREPLAY_TEST_DATABASE_URL=postgresql+psycopg://flooreplay_test@localhost:5435/flooreplay_release_test
export FLOORREPLAY_DATABASE_URL="$FLOORREPLAY_TEST_DATABASE_URL"
export FLOORREPLAY_OPENAI_API_KEY= FLOORREPLAY_ANTHROPIC_API_KEY=
make migrate seed verify dataset-verify
```

For Playwright, use a fresh owner sandbox so the signed-in journey tests its first policy adoption. Start `make backend-dev` in a separate shell with the same database and provider settings. Once the [API readiness check](http://localhost:8000/api/v1/health/ready) succeeds, run these commands from the repository root with the test environment still exported. Playwright starts Vite.

```sh
export E2E_USERNAME="browser-owner-$(date +%s)"
export E2E_PASSWORD=disposable-browser-test-password
export E2E_PRIVATE_SANDBOX=1
(cd backend && uv run python -c 'import os; from flooreplay.auth import create_account; create_account(os.environ["E2E_USERNAME"], os.environ["E2E_PASSWORD"], "owner")')
(cd backend && uv run python -m flooreplay decisions-demo --owner "$E2E_USERNAME")
make e2e-install e2e
```

Use `make generate-api` after changing an HTTP schema. CI checks that OpenAPI, the TypeScript bindings, and the committed demo bundles match the implementation. [Verification workflow](.github/workflows/verify.yml)

## Scope and operations

- Evidence arrives as CSVs of up to 2 MiB and 10,000 rows. A file is refused if it has no data rows, if two rows give different values for one item, or if line efficiency is not a fraction. A material fabric or trims shortfall requires review. The workbench leaves split-shipment planning to the operator. [Product scope](PRODUCT.md)
- Note extraction is built and tested but not offered in the web app, and its 100-note benchmark has unreviewed draft labels, so no model accuracy is claimed. The anonymous replay limit is per process. [Scope decisions and known limits](RELEASE_STATUS.md#scope-decisions)
- Earlier versions remain available in the navigation. The sewing-line investigation workbench has its own [documentation](docs/v1/), and the operator-coverage product has a `coverage-v1` tag.
- Hosted deployment uses Vercel, Render and Neon. The runbooks cover that setup, container deployment, backups and recovery. [Hosted deployment](DEPLOY_VERCEL.md) · [Container deployment](DEPLOY.md)

## License

[MIT](LICENSE)
