# FloorReplay frontend

The React and TypeScript frontend for FloorReplay 2.0: the order list, order decision workbench, knowledge timeline, replay lab, review queue and CSV intake. Vite builds the app, React Router handles navigation and TanStack Query manages API data. `src/lib/decisions.ts` is the only module that calls the decisions API, using the bindings generated from the backend's OpenAPI contract. The earlier incident workbench and the operator-coverage archive stay reachable under "Earlier versions".

## Run locally

Use Node.js 22.12.0 or newer and pnpm 10.30.0. From this directory:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Start the API separately with `make backend-dev` from the repository root. Follow the [root README](../README.md) to configure PostgreSQL, run migrations and load seed data. Vite normally serves the frontend at `http://localhost:5173` and proxies `/api` to `http://localhost:8000`. Set `BACKEND_PROXY` when the local API uses another address.

Leave `VITE_API_BASE` unset to use the local proxy. For a hosted build, use the public API URL described in [.env.example](.env.example), ending in `/api/v1`. Vercel builds require HTTPS and reject credentials, query strings, fragments and a different path. Never put an OpenAI key, database URL or account password in a `VITE_*` variable. See the [Vercel deployment guide](../DEPLOY_VERCEL.md) for hosting configuration.

## Pages and sessions

| Route | Page |
|---|---|
| `/` | Order decisions: the urgent orders and the advice from their last saved evaluation |
| `/orders/:orderId` | Order decision workbench: gate, constraints, recommendation and the human record |
| `/orders/:orderId/timeline` | Knowledge timeline: replay the order at each knowledge time |
| `/lab` | Replay lab: compare a candidate policy and adopt it |
| `/review` | Review queue: orders awaiting a final decision and note fields that failed a check |
| `/imports` | CSV preview and publish |
| `/workspaces` | Workspace management |
| `/operations` | Operational receipts (owners) |
| `/investigations`, `/incidents/:id`, `/incidents/imports`, `/demo`, `/evaluation` | Earlier version: shortfall investigations (v1) |
| `/coverage`, `/coverage/*` | Earlier version: archived operator-coverage workbench |

The hosted build (`VITE_API_BASE` set) shows a notice while the API wakes from idle and keeps retrying reads for about two minutes. The free API host sleeps when unused.

Owners and invited reviewers sign in through the app shell. The session token stays in browser memory, so reloading the page requires another sign-in. Sign-in, sign-out and session expiry clear the query cache. A `401` response for the current authenticated session expires it and prompts the user to sign in again.

Pages load on demand. Page error boundaries provide recovery when rendering fails, and unmatched routes show a not-found page.

## Build and verify

Run these commands from this directory:

```sh
pnpm lint
pnpm build
pnpm preview
```

`pnpm build` runs the TypeScript build before creating the static site. `pnpm preview` serves that build locally. To refresh generated API types after backend contract changes, run `make generate-api` from the repository root; it exports `backend/openapi.json` and regenerates `src/lib/generated-api.ts`.

Playwright tests need a running API with seed data. From the repository root, run `make e2e-install` to install Chromium, then `make e2e`. The test configuration starts or reuses a Vite server. `E2E_BASE_URL` selects a different frontend address.

[PRODUCT.md](../PRODUCT.md) and [ARCHITECTURE.md](../ARCHITECTURE.md) describe the order decision product. The [v1 product guide](../docs/v1/PRODUCT.md) and [DEVELOPMENT.md](../docs/v1/DEVELOPMENT.md) cover the earlier versions.
