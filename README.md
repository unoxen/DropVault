# DropVault

DropVault is a limited-drop store for in-game offers with **pooled** and **numbered (`#1..#N`)** stock, short-lived reservations (`RESERVATION_TTL_SECONDS`, default `420s`), webhook-confirmed payments via an interactive mock provider, one-time expiring gift claim links, and a role-protected Back Office.

**PostgreSQL 16 is the single source of truth** (no server cache in v1). Every inventory, limit, order, and payment transition executes as a conditional `UPDATE` or guarded upsert under `READ COMMITTED`, backed by database `CHECK` and `UNIQUE` constraints. Full architecture rationale, KPIs, scale design, and failure modes live in [`DECISIONS.md`](./DECISIONS.md).

## Architecture & Services

| Compose Service | Host URL / Bind          | Role                                                                                         |
| --------------- | ------------------------ | -------------------------------------------------------------------------------------------- |
| `api`           | `http://localhost:8080`  | **DropVault Web App** (built React SPA) + Fastify API (`/api/*`), migrations, seed & workers |
| `payments-mock` | `http://localhost:4000`  | Interactive mock checkout (`/pay`), signed webhook dispatcher, `/simulate`, `/refunds`       |
| `postgres`      | `127.0.0.1:5432`         | PostgreSQL 16 primary store (`pgdata` volume)                                                |
| `proof-tests`   | Compose `--profile test` | Sequential black-box HTTP proof suite hitting `http://api:3000` directly                     |

### Repository Layout

- `packages/shared/` — `@dropvault/shared`: Zod request/response schemas, domain enums, error codes.
- `apps/api/` — `@dropvault/api`: Fastify API, `pg` pool, migration runner, seed, workers, SPA host.
- `apps/payments-mock/` — `@dropvault/payments-mock`: Mock payment provider & checkout UI.
- `apps/web/` — `@dropvault/web`: React 19 + Vite + TypeScript storefront & Back Office.
- `tests/proof/` — `@dropvault/proof-tests`: Deterministic black-box HTTP proof tests (`00`–`04`).
- `db/migrations/` — Plain SQL migrations applied automatically at API boot.
- `DECISIONS.md` — Architecture decisions (D1–D7), KPIs, scale design, F1–F12 register, AI workflow.
- `AGENTS.md` / `CLAUDE.md` — Coding-agent invariants, commands, and Definition of Done (`CLAUDE.md` points to `AGENTS.md`).
- `AI_LOG.md` — Verbatim chronological log of main prompts.

## Quick Start (Clean Machine, < 10 min)

Prerequisites: Docker with Compose v2 (`docker compose`) and `openssl`.

```bash
./scripts/bootstrap.sh
docker compose up -d --build
```

1. `./scripts/bootstrap.sh` verifies Docker + Compose v2 and creates a git-ignored `.env` (`chmod 600`) from `.env.example` with 4 independent 32-byte random secrets (`POSTGRES_PASSWORD`, `WEBHOOK_SECRET`, `PROVIDER_API_KEY`, `TEST_CONTROL_TOKEN`). Re-running keeps `.env` intact unless `--force` is passed.
2. `docker compose up -d --build` builds one shared multi-stage image (`dropvault:local`), starts Postgres 16, applies SQL migrations at boot under `pg_advisory_lock`, seeds the database if empty, and starts the **DropVault Web App & API** at `http://localhost:8080` (the `api` container serves both the built React frontend and `/api/*` on the same origin) plus `payments-mock` at `http://localhost:4000`.

Wait for startup and verify health:

```bash
curl -fsS http://localhost:8080/api/health
# {"status":"ok","db":"up","serverTime":"...","clockOffsetMs":0,"version":"0.1.0"}
```

### Open the Web App

- **Storefront & Catalog:** [`http://localhost:8080`](http://localhost:8080) — sign in with `player1` / `player1234` (see full account table below).
- **Back Office (Admin):** [`http://localhost:8080/admin`](http://localhost:8080/admin) — sign in with `admin` / `admin1234`.
- **Mock Payment Provider:** [`http://localhost:4000`](http://localhost:4000) — opened automatically via checkout redirect.
- **Logs & Shutdown:** Run `docker compose logs -f api` to stream logs; run `docker compose down -v` to stop services and wipe local state.

## Seeded Data & Test Accounts

| Username  | Display Name   | Role     | Password     |
| --------- | -------------- | -------- | ------------ |
| `admin`   | Vault Operator | `admin`  | `admin1234`  |
| `player1` | Aria Vance     | `player` | `player1234` |
| `player2` | Kai Mercer     | `player` | `player1234` |
| `player3` | Nova Lin       | `player` | `player1234` |
| `player4` | Rook Sterling  | `player` | `player1234` |
| `player5` | Zara Kestrel   | `player` | `player1234` |

The relative-time seed creates **3 games** (`Aether Rift`, `Iron Horizon`, `Neon Drifters`) and **150 offers** spanning all 4 categories (`currency_pack`, `skin`, `bundle`, `battle_pass`) and all 4 derived drop states (`upcoming`, `live`, `sold_out`, `ended`), including **2 featured upcoming drops** opening at `+5m` (`Astral Blade — Founder's Edition`, numbered, 100 units) and `+15m` (`Titan Core 5,000 Vault Pack`, pooled, 2,500 units) from seed time. Every `sold_out` offer includes matching confirmed orders, payments, webhook events, usage rows, and (for numbered drops) sold unit rows so invariant reconciliation passes with zero drift.

Re-seed with fresh relative-time windows (refused when `APP_ENV=production`):

```bash
docker compose exec api node apps/api/dist/seed.js --reset
# or on host:
pnpm seed -- --reset
```

## Using Gift Links (Log Delivery)

When a gift purchase is confirmed by webhook, the API emits one structured JSON log line after commit with `event: "gift.link_issued"` containing the one-time claim URL:

```bash
docker compose logs api | grep gift.link_issued
```

Open the logged `claimUrl` in a browser:

1. The recipient must sign in — unauthenticated visits redirect to `/login?next=/gift/<token>`, preserving the token across login.
2. Click **Open gift** to claim (explicit mutation, never auto-claimed on page load).
3. A different logged-in player receives `404 GIFT_LINK_INVALID` without consuming the token.
4. If the rightful recipient reopens an already-claimed link, the API returns `409 ALREADY_CLAIMED` with a link to **My Purchases**.

## Running Proof Tests & Verify Skill

With the stack running, execute the deterministic black-box proof suite (`00-smoke` through `04-expiry`):

```bash
./scripts/verify.sh
```

`scripts/verify.sh` runs `docker compose --profile test run --rm --no-deps proof-tests` sequentially (`fileParallelism: false`), installs an `EXIT`/`INT`/`TERM` clock-reset trap so interrupted runs leave `clockOffsetMs: 0`, and prints a pass/fail KPI table with observed stock numbers. To check for flakiness across repeated runs:

```bash
PROOF_REPEAT=5 ./scripts/verify.sh
```

Agent verify skills wrap the same script:

- Primary: [`.agents/skills/verify-dropvault/SKILL.md`](./.agents/skills/verify-dropvault/SKILL.md)
- Claude Code mirror: [`.claude/skills/verify-dropvault/SKILL.md`](./.claude/skills/verify-dropvault/SKILL.md)

> **Operational warning:** Run `./scripts/verify.sh` **when nobody is actively demoing the store**. Proof Test #4 advances the in-memory `ControllableClock` by `TTL + 1s` for ~1 second and resets it to `0` in `afterAll` (and `globalSetup`). While advanced, the 1-second reservation sweeper can expire active manual holds early, and any real payment arriving during that window will be auto-refunded. After `verify.sh` finishes, confirm `clockOffsetMs` is `0` on `GET http://localhost:8080/api/health`.

## Local Development & Debugging

Run Postgres in Docker and start the Node/Vite services on the host with live reload:

```bash
docker compose up -d postgres
pnpm dev
```

- API: `http://localhost:3000` (Node inspector `:9229`)
- Payments mock: `http://localhost:4000` (Node inspector `:9230`)
- Web (Vite dev server with `/api` proxy): `http://localhost:5173`

Quality gates:

```bash
pnpm typecheck
pnpm build
pnpm test
pnpm format:check
```

Debugging tools included:

- **VS Code:** 4 launch configs in [`.vscode/launch.json`](./.vscode/launch.json) (`Launch API (tsx)`, `Launch Mock (tsx)`, `Attach API :9229`, `Debug proof tests`).
- **Request correlation:** Structured `pino` JSON logs with `x-request-id` echoed on every response and error body (`{ code, message, requestId }`).
- **PostgreSQL visibility:** `log_lock_waits=on`, `deadlock_timeout=1s`, `log_min_duration_statement=100` enabled in `compose.yaml`.
- **Live diagnostics:** Back Office live stock reconciliation badge (`Reconciled` vs `Inventory drift detected`) and webhook delivery log directly on the mock `/pay` page.

## Out of Scope / Cut for v1

- **No server-side cache / Redis** — Postgres is the sole source of truth for correctness and simplicity; micro-caching & 300k-player scale design are specified in [`DECISIONS.md`](./DECISIONS.md).
- **No email server / Mailpit** — gift links are delivered via `gift.link_issued` logs to keep setup at 2 commands and minimal containers; recipient login is enforced on claim.
- **No extra infrastructure containers (`nginx`, `dbmate`, `compose.dev.yaml`, `pg_stat_statements`)** — API serves the built SPA via `@fastify/static` (same-origin, no CORS, no proxy connection cap), runs SQL migrations at boot under `pg_advisory_lock`, and host `pnpm dev` handles hot-reload/debugging.
- **No player registration or password reset** — seeded accounts cover demo and testing flows.
- **No "Pause Drop" implementation** — specified as the proposed v2 Back Office capability in [`DECISIONS.md`](./DECISIONS.md) (no stubbed UI).
- **No gift link re-send or gift-hold rate limiting** — raw claim tokens are never stored (SHA-256 hash only); gift-hold griefing mitigations are documented in [`DECISIONS.md`](./DECISIONS.md) (F4).
- **No manual admin refund button, multi-currency, i18n, or cloud deployment** — deferred in favor of strict inventory, webhook, and expiry correctness.
