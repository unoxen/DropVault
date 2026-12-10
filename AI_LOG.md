# AI Prompt History

## Conversation: DropVault Architecture And Decisions

### Prompt 1
`/plan` The attached file is the DropVault test task. Propose concise and concrete decisions for all 7 items in the section 4. Considerations:

PostgreSQL as the main source of truth. Do noe make it complex, do not build a complex decision with a cache layer at the beginning. It can be added later.

Propose the core data model and how we will run all 4 proof tests deterministically against the running stack.

Main stack is React + TypeScript, Node.js + TypeScript (from the attached file) and provide good debugging capabilities.

### Prompt 2
`/plan` 
Adjust the plan.

One clarification:
I am allowed to use Antigravity/Gemini instead of Claude. We will use `AGENTS.md` instead of `CLAUDE.md`. Let's have a `CLAUDE.md` file  with a short reference to a `AGENTS.md` file., Verify skill place in `.agents/skills/verify-dropvault/SKILL.md`. A `.claude/skills/verify-dropvault/SKILL.md` skill should have a reference to `.agents/skills/verify-dropvault/SKILL.md`.

Answers on the open questions in the written plan:
1. Agree with always auto-refund
2. I'd like to keep the clock controlled (fake). Add a technical reset endpoint that will run when Proof Test #4 finishes
3. Agree
4. Stick to the alternative: log line only. I also recommend that the recipient must be logged in to claim
5. Agree

### Prompt 3
`/grill-me` 
Grill me on the written plan and architecture and next possible critial failures:
1. If a gift expires or gets refunded late, can the buyer see what happened? What happens to the recipient's limit if a gift link expires not claimed? Are we sure a wrong player that clicks a gift link can't lose a token.
2. Can 500 parallel "reserve and pay" requests run out of a DB pool with 20 connections and throw 500 error? Also check for race conditions if a player that plays the first time sends 20 parallel requests at a time, or double-clicks checkout.
3. Can moving or resetting a test clock clash with one second sweeper or an incoming webhook?
4. For a 4–6 hour build, what extra containers or tooling (like Mailpit, a separate `dbmate` container, or `compose.dev.yaml`) can we omit for a 2-command setup?

#### Grill-Me Q&A

- **Q1/8 — Who sees a gift order in 'My purchases'? (fixes the buyer-can't-see-refund bug)**
  (Recommended) Show orders where I'm the buyer OR the recipient, labelled 'Gift to X' / 'Gift from Y'. Buyer sees payment status, refund, and claim state (link sent / opened / link expired) but NOT the receipt QR. Recipient sees only confirmed gifts, with receipt + QR. Late-refunded gifts are visible to the buyer only.

- **Q2/8 — What does an expired, unclaimed gift link mean?**
  (Recommended) An expired link is only a delivery event. Ownership, stock, and the recipient's limit don't change. The recipient still has it in My purchases; the buyer sees 'link expired, not opened'. No re-send in v1 (written up as a known gap).

- **Q3/8 — How should the gift claim behave on repeat calls?**
  (Recommended) An explicit 'Open gift' button (a mutation, not an effect). The token survives login via `?next=`. If the recipient opens an already-claimed link, they get `409 ALREADY_CLAIMED` with a link to My purchases. Everyone else gets the generic `404`. Add `Referrer-Policy: no-referrer` on the gift page.

- **Q4/8 — How do we handle gift-hold griefing of the recipient's limit?**
  Write it up in `DECISIONS` only; no code in v1.

- **Q5/8 — What should the pool and timeout policy be?**
  (Recommended) Pool max 20, acquire timeout 10s → `503 SERVER_BUSY` + `Retry-After` (never 500). Per-connection `lock_timeout=3s` and `statement_timeout=5s` (`55P03`/`57014` → 503), `idle_in_transaction_session_timeout=10s`. Proof tests call the API directly (`api:3000`, not through the proxy) and assert ZERO 5xx: every reserve must be 201 or 409.

- **Q6/8 — How do we protect against a reserve double-click?**
  (Recommended) Required `Idempotency-Key` header on reserve (the UI makes one UUID per click intent). `UNIQUE (buyer_id, idempotency_key)` on orders; the same key returns the existing order. Proof test 2b uses distinct keys, so the per-player limit stays the guard being proven. Plus the button is disabled while pending.

- **Q7/8 — What do we do about real (non-test) traffic while the clock is advanced?**
  (Recommended) Accept and document: 'run verify when nobody is demoing'. The clock is advanced for about 1 s, and reset runs in `afterAll` + `globalSetup`. Every advance/reset is logged at WARN with the offset, so any refund it causes can be traced.

- **Q8/8 — Which of these do we cut? (`scripts/bootstrap.sh` + `docker compose up --build` stay as the 2 setup commands)**
  - (Recommended) Drop the `dbmate` container: the API applies `db/migrations/*.sql` at boot under `pg_advisory_lock` (about 30-line runner, tracked in `schema_migrations`), then seeds if the DB is empty. Re-seed with `docker compose exec api node dist/seed.js --reset`.
  - (Recommended) Drop `compose.dev.yaml`: for development run `docker compose up postgres payments-mock` + `pnpm dev` on the host (`tsx watch --inspect`, Vite with a `/api` proxy). Native VS Code debugging, no bind-mount slowness on macOS. Reviewers still only need Docker.
  - (Recommended) Drop the nginx web container: the API serves the built SPA (`fastify-static`, immutable cache headers on hashed assets, no-cache on `index.html`). Same origin, no CORS, no nginx `worker_connections` limit to hit.
  - (Recommended) Drop `pg_stat_statements` (needs `shared_preload_libraries`). Keep `log_lock_waits` and `log_min_duration_statement`, which are flags only.

### Prompt 4
Create a detailed prompt to implement bootstrap part, Docker stuff and the `AGENTS.md` file according to requirements in the task and technical details in the plan.

### Prompt 5
continue

### Prompt 6
Create a detailed prompt for the step 2

### Prompt 7
Build a prompt for the step 2.

### Prompt 8
Create a detailed prompt for the step 2

### Prompt 9
Create a detailed prompt for the step 3

### Prompt 10
`/compact` summaraize the chat. Leave only sammary, the task attached document, and the plan

### Prompt 11
3 steps from the plan are impelemented
`/adversarial-review` Review the current implementation

### Prompt 12
Create a prompt to adress the listed issues

## Conversation: DropVault Step 1 Bootstrap

### Prompt 1
````
# Prompt — DropVault Step 1: Bootstrap, Docker, AGENTS.md

> Copy everything below the line into the coding agent as one prompt. It is self-contained: the agent does not need the planning conversation.

---

You are implementing **step 1 (bootstrap)** of **DropVault**, a limited-drop store for in-game offers (take-home task). The repository `/Users/admin/Projects/DropVault` is empty: git is initialized, there are no commits, and no starter kits or boilerplates are allowed. Your job in this step is the **workspace skeleton, the Docker setup, the 2-command bootstrap and the agent instruction files**. No domain logic.

## 0. Ground rules for this task

- **Minimal, real code.** Build only what this prompt lists. Don't create placeholders for later steps beyond what is explicitly asked. Don't add speculative abstractions.
- **Fail-fast config.** No hard-coded URLs, credentials or environment-specific values in code. Every app validates its env against a strict zod schema at startup and exits non-zero with a message that names each invalid variable. Never print secret values.
- **No secrets in the repo.** `.env` is git-ignored. `.env.example` contains only placeholders.
- **Verify before claiming.** Run every command in §9 and report the real output. Never claim a check passed without running it.
- **Stop when stuck.** If a requirement conflicts with another, or the same approach fails twice, stop and report instead of improvising. Example: the custom export condition in §3 doesn't work in both dev and the image.
- **Real commit history.** Make small commits as listed in §10. Don't squash, don't push.

## 1. Fixed technical choices (do not change)

| Area | Choice |
|---|---|
| Runtime | Node **24** (`.nvmrc` = `24`, `"engines": {"node": ">=24"}`) |
| Package manager | **pnpm** via corepack; pin the current pnpm 10.x in root `"packageManager"` |
| Language | TypeScript, `strict`, ESM everywhere (`"type": "module"`) |
| API / mock | **Fastify** + **zod** + **pino**; DB via **`pg`** (raw SQL, no ORM, no query builder) |
| Web | **React 19 + Vite + TypeScript** (Mantine and routing come in a later step; don't add them now) |
| Tests | **Vitest** (unit/integration + black-box proof tests over HTTP using `fetch`/undici) |
| DB | **PostgreSQL 16** (`postgres:16-alpine`) |
| Migrations | Plain SQL files in `db/migrations/`, applied by **our own small runner** at API boot (no dbmate, no node-pg-migrate) |
| Formatting | Prettier + `tsc` as the gate. No ESLint in this step. |

## 2. Repository layout to create

```
.
├── AGENTS.md                      # main agent instructions (see §8)
├── CLAUDE.md                      # pointer to AGENTS.md (exact content in §8)
├── AI_LOG.md                      # prompt log (see §8)
├── README.md                      # minimal quick start only (full README is a later step)
├── .env.example
├── .gitignore  .dockerignore  .prettierrc.json  .prettierignore  .nvmrc
├── package.json  pnpm-workspace.yaml  tsconfig.base.json
├── Dockerfile
├── compose.yaml
├── scripts/bootstrap.sh
├── .vscode/launch.json
├── db/migrations/.gitkeep         # schema comes in step 2
├── packages/shared/               # @dropvault/shared: zod schemas + error codes
├── apps/api/                      # @dropvault/api
├── apps/payments-mock/            # @dropvault/payments-mock
├── apps/web/                      # @dropvault/web
└── tests/proof/                   # @dropvault/proof-tests
```

## 3. Workspace & TypeScript

- `pnpm-workspace.yaml`: `apps/*`, `packages/*`, `tests/*`.
- `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `verbatimModuleSyntax`, `skipLibCheck`, `sourceMap`, `declaration` where needed. The Node packages use `module`/`moduleResolution` `NodeNext`; the web package uses `Bundler`.
- **Sharing `@dropvault/shared` without a watch build.** Use a custom export condition:
  ```json
  "exports": { ".": { "@dropvault/source": "./src/index.ts", "types": "./dist/index.d.ts", "default": "./dist/index.js" } }
  ```
  - Dev: run `tsx` with `--conditions=@dropvault/source`, set Vite's `resolve.conditions` to the same condition, and use the same condition in the Vitest config.
  - `customConditions: ["@dropvault/source"]` in the tsconfigs that resolve source.
  - Image/build: `pnpm -r build` builds `shared` first (topological order), and the runtime resolves `dist`.
  - **Verify both paths work.** If this fights you after two attempts, stop and report.
- `packages/shared/src/index.ts` exports only:
  - `ErrorCode` as a const object + type, with the initial codes `VALIDATION_FAILED`, `NOT_FOUND`, `SERVER_BUSY`, `INTERNAL`.
  - `ErrorBody` as a zod schema `{ code, message, requestId }`.
  - `HealthResponse` as a zod schema `{ status: 'ok' | 'degraded', db: 'up' | 'down', serverTime: string (ISO), clockOffsetMs: number, version: string }`.
- Root `package.json` scripts:
  - `dev`: runs api, payments-mock and web in parallel (`pnpm --parallel --filter @dropvault/api --filter @dropvault/payments-mock --filter @dropvault/web dev`)
  - `build`: `pnpm -r build`
  - `typecheck`: `pnpm -r typecheck`
  - `test`: `pnpm -r --filter !@dropvault/proof-tests test`
  - `test:proof`: proof tests against `API_URL` (default `http://localhost:8080`)
  - `format`, `format:check`

## 4. `apps/api` (skeleton only)

Files, each small and single-purpose:

- `src/config.ts`: zod env schema, parsed once at startup.
  - Variables: `APP_ENV` (`local` | `production`), `PORT` (default 3000), `DATABASE_URL`, `DB_POOL_MAX` (default 20), `LOG_LEVEL` (default `info`), `WEB_DIST_DIR` (optional; when set, the SPA is served from it), `PUBLIC_APP_URL`, `WEBHOOK_SECRET` (min 32 chars), `PROVIDER_API_KEY` (min 32 chars), `TEST_CONTROLS` (bool, default false), `TEST_CONTROL_TOKEN` (min 32 chars, **required when** `TEST_CONTROLS=true`), `RESERVATION_TTL_SECONDS` (default 420), `GIFT_CLAIM_TTL_HOURS` (default 72).
  - **Refuse to start** if `TEST_CONTROLS=true` and `APP_ENV=production`.
  - On failure: print one line per invalid key (key name and reason only), then `process.exit(1)`.
  - Use `APP_ENV`, not `NODE_ENV`, for this guard: the image sets `NODE_ENV=production` for library behaviour while the local stack still needs test controls.
- `src/clock.ts`: `interface Clock { now(): Date; offsetMs(): number }` plus `SystemClock` (offset 0). The controllable clock is a later step. Add a short comment: domain code reads time only through `Clock`, once per unit of work.
- `src/db/pool.ts`: a `pg.Pool` built from config.
  - Settings: `max: DB_POOL_MAX`, `connectionTimeoutMillis: 10_000`, `application_name: 'dropvault-api'`, `options: '-c lock_timeout=3000 -c statement_timeout=5000 -c idle_in_transaction_session_timeout=10000'`.
  - Export a `withTransaction(fn)` helper: BEGIN/COMMIT/ROLLBACK, always releases the client, READ COMMITTED.
- `src/db/migrate.ts`: the migration runner, also runnable as CLI via `node dist/db/migrate.js`.
  - Reads `db/migrations/*.sql` (path from config/arg) in lexicographic order.
  - Takes `pg_advisory_lock(<fixed bigint key>)` on a **dedicated client** for the whole run and unlocks in `finally`.
  - Creates `schema_migrations(version text primary key, checksum text not null, applied_at timestamptz not null default now())` if missing.
  - Applies each pending file in **its own transaction** and records its sha256 checksum.
  - **Fails** (non-zero exit, clear message) if an already-applied file's checksum changed.
  - An empty directory is a no-op. Logs each applied version.
- `src/http/errors.ts`: Fastify error handler that always returns `ErrorBody`.
  - Mapping: zod/validation → 400 `VALIDATION_FAILED`; pg `55P03` (lock timeout), `57014` (statement timeout) and pool acquire timeout → **503 `SERVER_BUSY`** with a `Retry-After: 1` header; everything else → 500 `INTERNAL` with a generic message (log the stack, never return it).
  - Unknown `/api/*` routes → 404 `NOT_FOUND` JSON.
- `src/http/server.ts`: `buildServer(deps)`, which returns a Fastify instance so tests can use `inject`. It sets up:
  - **Request id:** `genReqId` takes `x-request-id` if it is a valid UUID, else `randomUUID()`. Echo it in the `x-request-id` response header and in the pino log bindings.
  - **pino:** `redact` covers `req.headers.authorization`, `req.headers.cookie`, `req.headers["x-test-token"]` and `*.password`. Pretty output only when stdout is a TTY (`pino-pretty` as a dev dependency, used via the `transport` option only in that case).
  - **`Cache-Control: no-store`** on every `/api/*` response.
  - **`GET /api/health`:** runs `SELECT 1` and returns `HealthResponse`: `serverTime` from `Clock`, `clockOffsetMs` from `Clock`, `version` from the package.json version. Status 200 when the DB is up, **503** with `db: 'down'` otherwise.
  - **SPA (only when `WEB_DIST_DIR` is set):** `@fastify/static` serves `assets/*` with `Cache-Control: public, max-age=31536000, immutable` and `index.html` with `no-cache`. Non-`/api` GET requests that accept HTML fall back to `index.html`.
- `src/main.ts`: boot order is **load config → create pool → run migrations → (seed: added in step 2, do not stub) → listen on `0.0.0.0:PORT`**. Graceful shutdown on SIGTERM/SIGINT: `fastify.close()`, then `pool.end()`, then exit 0.
- Scripts:
  - `dev`: `tsx watch --conditions=@dropvault/source --env-file-if-exists=../../.env --inspect=9229 src/main.ts`. If tsx rejects a flag, pass it through `NODE_OPTIONS` and report.
  - `build`: `tsc -p tsconfig.build.json`
  - `start`: `node --enable-source-maps dist/main.js`
  - `typecheck`, `test`
- Tests in `apps/api/test/`:
  - `health.test.ts` (`fastify.inject`): DB up → 200 with a body that passes `HealthResponse`; DB down (pool pointed at a closed port) → 503 `db:'down'`; unknown `/api/x` → 404 `ErrorBody` with a `requestId` that matches the response header.
  - `config.test.ts`: a missing `WEBHOOK_SECRET` fails; `TEST_CONTROLS=true` + `APP_ENV=production` fails; `TEST_CONTROLS=true` without a token fails.
  - `migrate.int.test.ts` (needs the compose Postgres; skip with a clear message only if `DATABASE_URL` is unset):
    - Create a uniquely named temporary database and drop it in `afterAll`.
    - Use a fixtures directory with two tiny SQL files.
    - Assert: applies both; second run is a no-op; **two runs started concurrently** both succeed with each file applied exactly once; a changed checksum makes the run fail.

## 5. `apps/payments-mock` (skeleton only)

- Fastify on `PORT` (default 4000). Zod config: `APP_ENV`, `PORT`, `PUBLIC_URL`, `API_INTERNAL_URL` (where webhooks go: `http://api:3000` in compose, `http://localhost:3000` in host dev), `WEBHOOK_SECRET`, `PROVIDER_API_KEY`, `LOG_LEVEL`. Same fail-fast behaviour and request-id/pino setup as the API (duplicate the ~20 lines; don't build a shared server package yet).
- `GET /health` → `{ status: 'ok' }`. Pay page, signing, `/simulate` and `/refunds` come in a later step.
- Scripts mirror the API, with `--inspect=9230` in `dev`.

## 6. `apps/web` (skeleton only)

- Vite React TS app written by hand (don't keep template demo assets).
- `vite.config.ts`: `resolve.conditions` includes `@dropvault/source`; `server.port = 5173`; `server.proxy['/api'] = 'http://localhost:3000'`; `build.sourcemap = true`.
- `App.tsx`: calls `/api/health` once, validates the response with `HealthResponse` from `@dropvault/shared`, and shows `API ok / DB up / server time`, or the `ErrorBody.requestId` on failure. That's all.

## 7. Docker, compose, bootstrap

### `Dockerfile` (one multi-stage file, **one final image** used by api, payments-mock and proof-tests)
- Base: `node:24-alpine`; `corepack enable`.
- Layer caching: copy `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` and every workspace `package.json` first, then `pnpm install --frozen-lockfile` with a BuildKit cache mount for the pnpm store. Copy the sources after that, then `pnpm -r build`.
- The final stage keeps the full workspace `node_modules`, **including dev deps**, so the same image can run Vitest proof tests. Add a comment: this is a local/demo image, not a hardened production image. That trade-off was chosen for build speed and simplicity.
- Copy `apps/web/dist` to `/app/public`. Set `NODE_ENV=production`. Run as the non-root `node` user. `WORKDIR /app`.
- Default `CMD` = API start. Other services override `command`.
- The total cold build on a clean machine must stay well under 10 minutes. Report the measured time.

### `compose.yaml`
- **postgres:** `postgres:16-alpine`.
  - Env `POSTGRES_USER/PASSWORD/DB` from `.env`; named volume `pgdata`; ports `127.0.0.1:5432:5432`.
  - `command: postgres -c log_lock_waits=on -c deadlock_timeout=1s -c log_min_duration_statement=100`.
  - Healthcheck: `pg_isready -U $$POSTGRES_USER -d $$POSTGRES_DB`.
- **api:** `build: .`, `image: dropvault:local`, `init: true`.
  - `depends_on: postgres: condition: service_healthy`; ports `127.0.0.1:8080:3000`.
  - `environment`: `APP_ENV=local`, `DATABASE_URL=postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}`, `WEB_DIST_DIR=/app/public`, `PUBLIC_APP_URL=http://localhost:8080`, `TEST_CONTROLS=true`, plus the secrets from `.env` via `${VAR:?run ./scripts/bootstrap.sh}` interpolation so a missing `.env` fails loudly.
  - Healthcheck: `wget -qO- http://localhost:3000/api/health || exit 1`.
- **payments-mock:** the same `image: dropvault:local` (no second build), `init: true`, `command: node --enable-source-maps apps/payments-mock/dist/main.js`, ports `127.0.0.1:4000:4000`, `API_INTERNAL_URL=http://api:3000`, `PUBLIC_URL=http://localhost:4000`, secrets as above, healthcheck on `/health`.
- **proof-tests:** `profiles: [test]`, same image, `depends_on: api: condition: service_healthy`, `environment: API_URL=http://api:3000` (the tests talk to the API directly, never through a proxy), plus `PAYMENTS_URL=http://payments-mock:4000` and `TEST_CONTROL_TOKEN`. Command runs the proof-tests package's Vitest once (`--run`).
- No other services: no nginx, no mail catcher, no migration container, no dev overlay file.

### `.env.example` (committed; placeholders only, each with a one-line comment)
```
POSTGRES_USER=dropvault
POSTGRES_PASSWORD=__GENERATE__
POSTGRES_DB=dropvault
# Host-only (pnpm dev). Containers get DATABASE_URL from compose.yaml, which overrides this.
DATABASE_URL=postgres://dropvault:__POSTGRES_PASSWORD__@localhost:5432/dropvault
WEBHOOK_SECRET=__GENERATE__
PROVIDER_API_KEY=__GENERATE__
TEST_CONTROL_TOKEN=__GENERATE__
APP_ENV=local
TEST_CONTROLS=true
PUBLIC_APP_URL=http://localhost:5173
PUBLIC_URL=http://localhost:4000
API_INTERNAL_URL=http://localhost:3000
RESERVATION_TTL_SECONDS=420
GIFT_CLAIM_TTL_HOURS=72
LOG_LEVEL=info
```

### `scripts/bootstrap.sh` (bash, `set -euo pipefail`, executable)
1. Check that `docker` and `docker compose` (v2) exist. If not, print a clear message and exit 1.
2. If `.env` exists: print "kept existing .env" and exit 0 unless `--force` was given.
3. Copy `.env.example` → `.env`. Replace **each** `__GENERATE__` with an independent `openssl rand -hex 32`; if openssl is missing, fall back to `od -An -tx1 -N32 /dev/urandom | tr -d ' \n'`. Replace `__POSTGRES_PASSWORD__` with the generated Postgres password.
4. `chmod 600 .env`. Print the next command: `docker compose up --build`. Never echo the secrets.

### Other files
- `.gitignore`: `node_modules`, `dist`, `.env`, `*.log`, `coverage`, `proof-report.json`, `.DS_Store`.
- `.dockerignore`: `node_modules`, `**/dist`, `.env`, `.git`, `coverage`, `*.log`.
- `.vscode/launch.json`, four configurations:
  - "Launch API (tsx)": runtime `pnpm`, `--filter @dropvault/api dev`, `console: integratedTerminal`
  - "Launch Mock (tsx)"
  - "Attach API :9229" with `restart: true`
  - "Debug proof tests": Vitest `--inspect-brk --no-file-parallelism`, `env.API_URL=http://localhost:8080`

### `tests/proof` (harness only in this step)
- `vitest.config.ts`: `fileParallelism: false`, a tiny custom `sequence.sequencer` that **sorts files by filename** (so `01-…` to `04-…` run in order), `testTimeout: 60_000`, and include `*.proof.ts`.
- `src/env.ts`: zod-validated `API_URL`, `PAYMENTS_URL`, `TEST_CONTROL_TOKEN`.
- `00-smoke.proof.ts`: `GET ${API_URL}/api/health` → 200, `db: 'up'`, body passes `HealthResponse`; `GET ${PAYMENTS_URL}/health` → 200.

## 8. Agent files

### `CLAUDE.md` (exact content)
```md
# CLAUDE.md
All agent instructions for this repository live in [AGENTS.md](./AGENTS.md). Read and follow it.

@AGENTS.md
```

### `AGENTS.md`
Concise: about 120–160 lines, no filler, imperative voice. Required sections:

1. **What DropVault is.** 3–4 lines: limited drops, pooled and numbered stock, reservations with expiry, purchases confirmed only by a signed payment webhook, gifts, back office.
2. **Repo map.** The layout from §2, one line each.
3. **Commands.** Setup (`./scripts/bootstrap.sh`, `docker compose up --build`), host dev (`docker compose up -d postgres` then `pnpm dev`; API :3000, mock :4000, web :5173), `pnpm typecheck`, `pnpm test`, `pnpm format:check`, proof tests (`docker compose --profile test run --rm proof-tests`), re-seed (step 2, mark as "coming"), and how to read logs (`docker compose logs -f api`).
4. **Non-negotiable invariants.** Copy verbatim, then keep in sync with the code:
   - A unit is never sold twice; stock never goes below zero. DB `CHECK` constraints are the backstop, never the only guard.
   - Every state change is **one conditional `UPDATE`/upsert guarded by the expected from-state**, in a short READ COMMITTED transaction. No read-then-write in application code for inventory, limits, orders or payments.
   - **Global lock order:** `payment → order → usage → units → offer`. Numbered serials are locked in ascending serial order.
   - **No external I/O (HTTP, provider calls, logging of gift links) while holding a pooled connection or inside a transaction.** Side effects run after commit.
   - **Time comes only from `Clock`**, read **once per unit of work** and passed into SQL as a parameter. Never use SQL `now()` or `Date.now()` in domain code. Webhook signature skew uses real wall-clock time.
   - A purchase is confirmed **only** by a verified webhook, never by a browser redirect.
   - Authorization is enforced on the server. A player never reads another player's data; unauthorized resources return 404.
   - Postgres is the only store. No cache in front of anything that decides a sale.
5. **Error & logging contract.** `{code, message, requestId}`; 503 `SERVER_BUSY` for pool/lock/statement timeouts; pino with request id; log every state transition with `orderId/paymentId/offerId/from/to`; never log secrets or session tokens.
6. **Config.** Every new env var goes into the zod schema and into `.env.example` (placeholder) in the same change. No hard-coded URLs or secrets.
7. **Testing rules.** Never weaken, skip or delete an assertion to make a test pass. Proof tests are black-box HTTP against the running stack, create their own drops and players, and run sequentially. The four proof tests (no oversell pooled; one winner per serial + per-player limit; webhook exactly-once; expiry with the controlled clock) are the definition of correct. List them, marked "added in step 6".
8. **Working agreement.** Small, scoped diffs; plan first for changes to schema, public API contracts, state machines, auth or concurrency; stop and escalate after two failed fixes; high-signal comments only; real commit history with conventional messages, never squash.
9. **Definition of done.** `pnpm typecheck && pnpm test && pnpm format:check` green, the stack starts with the two setup commands, the proof tests are green, and docs (README/DECISIONS) are updated when behaviour changes.
10. **AI log.** Append every main prompt word for word to `AI_LOG.md`, in order.
11. **Verify skill.** "`.agents/skills/verify-dropvault/SKILL.md` (added in step 6) runs the proof tests and prints the report."

### `AI_LOG.md`
Create it with a short header explaining the format (`## <n>. <date> — <title>` followed by the prompt in a fenced block). Append **this prompt verbatim** as the next entry. If earlier planning prompts are provided to you, keep them in order above it; don't invent any.

### `README.md` (minimal)
Title, a one-paragraph description, **Quick start** (the two commands, the URLs :8080 and :4000, "test logins: added with the seed in step 2"), and **Dev & debugging** (host dev commands, inspector ports 9229/9230, the VS Code configs). The full README comes later.

## 9. Verification (run all of it, report actual output)

```bash
# Static checks
pnpm install
pnpm typecheck
pnpm format:check
pnpm build

# Clean-machine path (time the full sequence)
rm -f .env
./scripts/bootstrap.sh                 # creates .env with 4 distinct random secrets
./scripts/bootstrap.sh                 # second run: "kept existing .env", file unchanged
docker compose up --build -d --wait    # all services healthy
curl -fsS http://localhost:8080/api/health          # 200, db "up", clockOffsetMs 0
curl -fsSI http://localhost:8080/api/health | grep -i -E 'cache-control: no-store|x-request-id'
curl -fsS http://localhost:8080/ | grep -i '<div id="root"'   # SPA served by the API
curl -fsSI http://localhost:8080/assets/<a built asset> | grep -i immutable
curl -fsS http://localhost:4000/health
docker compose --profile test run --rm proof-tests  # 00-smoke green

# Unit/integration (against the compose Postgres)
pnpm test                              # health, config, migrate.int all green

# Negative checks
docker compose run --rm -e WEBHOOK_SECRET= api      # exits non-zero, names WEBHOOK_SECRET, prints no secret values
docker compose run --rm -e APP_ENV=production api   # refuses: TEST_CONTROLS with production
docker compose stop postgres && curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8080/api/health   # 503
docker compose start postgres

# Host dev path
docker compose stop api payments-mock
pnpm dev                               # api :3000 (inspector 9229), mock :4000 (9230), web :5173
# open http://localhost:5173 → shows "API ok / DB up" via the Vite proxy; stop with Ctrl-C

# Hygiene
git status --porcelain                 # .env must NOT appear
git grep -n -I -E '[0-9a-f]{64}' -- . ':!pnpm-lock.yaml' || echo "no hex secrets committed"
docker compose down                    # keep the volume
```

**Acceptance criteria:**
- Every command above behaves as annotated.
- Cold `docker compose up --build` time is reported, and it is well under 10 minutes.
- No file outside the scope of this prompt was created.

## 10. Commits (in this order, conventional messages, no squash, no push)

1. `chore: scaffold pnpm workspace, TypeScript base config and Prettier`
2. `feat(shared): error codes and health response schemas`
3. `feat(api): fail-fast config, pg pool with timeouts, migration runner, health endpoint and SPA serving`
4. `feat(payments-mock,web): minimal skeletons with health checks`
5. `build: single multi-stage Dockerfile and compose stack with proof-test profile`
6. `chore: bootstrap script, env template and VS Code debug configs`
7. `test(proof): sequential proof-test harness with smoke test`
8. `docs: AGENTS.md, CLAUDE.md pointer, minimal README and AI_LOG`

## 11. Explicitly out of scope (do not implement)

DB schema and seed, Clock control and `/__test/*` routes, auth/sessions, inventory/reservation/order/payment logic, the webhook handler, the mock pay page, `/simulate` and `/refunds`, the Mantine theme and any UI beyond the health view, the verify skill files and `scripts/verify.sh`, `DECISIONS.md`.

## 12. Final report format

1. **Files created**, grouped by area.
2. **Commands run**, each with pass/fail and the relevant output lines; include the measured cold build time.
3. **Deviations** from this prompt, each with the reason.
4. **Open issues / risks** for step 2.
````

## Conversation: DropVault Step 2 Schema And Seed

### Prompt 1
````
`/goal` 
# Prompt — DropVault Step 2: Schema + Seed

> Copy everything below the line into the coding agent as one prompt. It is self-contained: the agent does not need the planning conversation.

---

You are implementing **step 2 (PostgreSQL schema + seed)** of **DropVault** in `/Users/admin/Projects/DropVault`. Step 1 (workspace skeleton, `pg` pool, migration runner, Docker stack, `AGENTS.md`) is already committed on `main`. Read `AGENTS.md` first and follow every rule in it.

Your job in this step is the **initial database schema (`db/migrations/0001_init.sql`)**, the **scrypt password hashing helper**, the **idempotent relative-time seed (wired into API boot + `--reset` CLI)**, **shared domain enum definitions**, and **integration tests proving every DB constraint and cross-table invariant**. No HTTP domain routes (auth, catalog, reserve, webhooks, admin) yet.

## 0. Ground rules for this task

- **Minimal, scoped diff.** Touch only the files listed in this prompt. Do not implement Step 3+ endpoints, auth middleware, sweeper, or UI changes.
- **No SQL `now()` or `Date.now()` in domain/seed code.** Read `const now = clock.now()` **once** at the start of seeding and pass all timestamps as SQL parameters.
- **No slow work inside a DB transaction.** Compute all `scrypt` password hashes *before* opening the seed transaction. Batch inserts with `UNNEST` so the seed transaction finishes well within the pool's `statement_timeout=5000` and `idle_in_transaction_session_timeout=10000`.
- **Every seeded offer must satisfy full cross-table invariants.** Do not fake `sold_out` counters without matching confirmed `orders`, `payments`, `player_offer_usage`, and (for numbered) `units`. Every seeded row must pass reconciliation with zero diffs.
- **Verify before claiming.** Run every command in §8 and report real output.
- **Stop when stuck.** If a check fails twice or a constraint conflicts with the design, stop and report.
- **Real commit history.** Make small conventional commits as listed in §9. Do not squash, do not push.

## 1. Shared domain enums (`packages/shared/src/index.ts`)

Add `as const` objects + matching TypeScript types + `zod` schemas for the core database enums (keep existing `ErrorCode`, `ErrorBody`, `HealthResponse` unchanged):

- `UserRole`: `'player' | 'admin'`
- `Category`: `'currency_pack' | 'skin' | 'bundle' | 'battle_pass'`
- `StockType`: `'pooled' | 'numbered'`
- `DropState`: `'upcoming' | 'live' | 'sold_out' | 'ended'`
- `UnitStatus`: `'available' | 'reserved' | 'sold'`
- `OrderStatus`: `'reserved' | 'confirmed' | 'expired' | 'payment_failed'`
- `PayStatus`: `'pending' | 'succeeded' | 'failed' | 'refund_pending' | 'refunded'`

No route DTOs yet (those belong to Steps 3–4).

## 2. Database schema (`db/migrations/0001_init.sql`)

Remove `db/migrations/.gitkeep` and create `db/migrations/0001_init.sql` (applied once in a single transaction by the existing runner in `apps/api/src/db/migrate.ts`).

Include the exact enums, tables, constraints, and indexes below:

```sql
CREATE TYPE user_role    AS ENUM ('player', 'admin');
CREATE TYPE category     AS ENUM ('currency_pack', 'skin', 'bundle', 'battle_pass');
CREATE TYPE stock_type   AS ENUM ('pooled', 'numbered');
CREATE TYPE unit_status  AS ENUM ('available', 'reserved', 'sold');
CREATE TYPE order_status AS ENUM ('reserved', 'confirmed', 'expired', 'payment_failed');
CREATE TYPE pay_status   AS ENUM ('pending', 'succeeded', 'failed', 'refund_pending', 'refunded');

CREATE TABLE users (
  id uuid PRIMARY KEY,
  username text UNIQUE NOT NULL,
  display_name text NOT NULL,
  password_hash text NOT NULL,              -- node:crypto scrypt, no native deps
  role user_role NOT NULL DEFAULT 'player'
);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,             -- sha256 of 32-byte random cookie value
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

CREATE TABLE games (
  id uuid PRIMARY KEY,
  slug text UNIQUE NOT NULL,
  name text NOT NULL
);

CREATE TABLE offers (
  id uuid PRIMARY KEY,
  game_id uuid NOT NULL REFERENCES games (id),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  category category NOT NULL,
  price_cents int NOT NULL CHECK (price_cents > 0),
  stock_type stock_type NOT NULL,
  total_stock int NOT NULL CHECK (total_stock > 0),
  available_count int NOT NULL CHECK (available_count >= 0),
  reserved_count int NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  sold_count int NOT NULL DEFAULT 0 CHECK (sold_count >= 0),
  per_player_limit int NOT NULL CHECK (per_player_limit >= 1),
  opens_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  CHECK (available_count + reserved_count + sold_count = total_stock),
  CHECK (ends_at > opens_at)
);
CREATE INDEX offers_opens_at_idx ON offers (opens_at);
CREATE INDEX offers_game_category_idx ON offers (game_id, category);
CREATE INDEX offers_price_cents_idx ON offers (price_cents);

CREATE TABLE orders (                       -- = reservation ledger
  id uuid PRIMARY KEY,
  offer_id uuid NOT NULL REFERENCES offers (id),
  buyer_id uuid NOT NULL REFERENCES users (id),
  recipient_id uuid NOT NULL REFERENCES users (id),
  quantity int NOT NULL CHECK (quantity >= 1),
  serials int[],                            -- immutable snapshot for history (numbered only)
  amount_cents int NOT NULL CHECK (amount_cents > 0),
  status order_status NOT NULL DEFAULT 'reserved',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  idempotency_key uuid NOT NULL,            -- from the Idempotency-Key header on reserve
  receipt_id text UNIQUE,                   -- 'rcpt_' + base64url(16 random bytes), set on confirm
  UNIQUE (buyer_id, idempotency_key),
  CHECK (expires_at > created_at),
  CHECK ((status = 'confirmed') = (receipt_id IS NOT NULL)),
  CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL))
);
CREATE INDEX orders_due_idx ON orders (expires_at) WHERE status = 'reserved';
CREATE INDEX orders_recipient_created_idx ON orders (recipient_id, created_at DESC);
CREATE INDEX orders_buyer_created_idx ON orders (buyer_id, created_at DESC);
CREATE INDEX orders_offer_created_idx ON orders (offer_id, created_at DESC);

CREATE TABLE units (                        -- numbered stock only
  offer_id uuid NOT NULL REFERENCES offers (id),
  serial int NOT NULL CHECK (serial >= 1),
  status unit_status NOT NULL DEFAULT 'available',
  order_id uuid REFERENCES orders (id),
  PRIMARY KEY (offer_id, serial),
  CHECK ((status = 'available') = (order_id IS NULL))
);
CREATE INDEX units_order_id_idx ON units (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX units_available_idx ON units (offer_id, serial) WHERE status = 'available';

CREATE TABLE player_offer_usage (
  offer_id uuid NOT NULL REFERENCES offers (id),
  player_id uuid NOT NULL REFERENCES users (id),
  held int NOT NULL DEFAULT 0 CHECK (held >= 0),
  purchased int NOT NULL DEFAULT 0 CHECK (purchased >= 0),
  PRIMARY KEY (offer_id, player_id)
);

CREATE TABLE payments (
  id uuid PRIMARY KEY,                      -- also the provider-side reference
  order_id uuid UNIQUE NOT NULL REFERENCES orders (id),
  amount_cents int NOT NULL CHECK (amount_cents > 0),
  status pay_status NOT NULL DEFAULT 'pending',
  refund_ref text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX payments_refund_pending_idx ON payments (updated_at) WHERE status = 'refund_pending';

CREATE TABLE webhook_events (
  id bigserial PRIMARY KEY,
  payment_id uuid REFERENCES payments (id),
  provider_event_id text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL,
  result text NOT NULL CHECK (
    result IN ('applied', 'duplicate', 'ignored_stale', 'late_refund', 'unknown_payment')
  )
);
CREATE INDEX webhook_events_payment_received_idx ON webhook_events (payment_id, received_at);

CREATE TABLE gift_claims (
  token_hash bytea PRIMARY KEY,             -- sha256 of 32-byte token; raw token only in the link
  order_id uuid UNIQUE NOT NULL REFERENCES orders (id),
  expires_at timestamptz NOT NULL,
  claimed_at timestamptz
);
```

Notes:
- `orders` is created before `units` so `units.order_id REFERENCES orders (id)` works inline.
- `drop_state` is derived at read time (`$now < opens_at` → `upcoming`, `$now >= ends_at` → `ended`, `available_count = 0` → `sold_out`, else `live`) — never stored as a column.

## 3. Password hashing helper (`apps/api/src/auth/password.ts`)

Use only `node:crypto` (`scrypt`, `randomBytes`, `timingSafeEqual`) — zero extra dependencies:

- Format: `scrypt$<N>$<r>$<p>$<saltHex>$<hashHex>` with explicit defaults `N = 16384`, `r = 8`, `p = 1`, `keylen = 64`, 16-byte random salt.
- Export `hashPassword(password: string): Promise<string>`.
- Export `verifyPassword(password: string, stored: string): Promise<boolean>`:
  - Parse and validate all 6 segments (reject invalid format, non-positive/unreasonable params, or length mismatch with `false` — never throw on malformed input).
  - Re-derive with the stored `N/r/p/salt` and compare with `timingSafeEqual`.

## 4. Seed module & CLI (`apps/api/src/db/seed.ts` + `apps/api/src/seed.ts`)

Split cleanly into:
1. `apps/api/src/db/seed.ts` — pure seed library `seedDatabase(pool, clock, options?)` used by both `main.ts` at boot and the CLI entrypoint.
2. `apps/api/src/seed.ts` — thin CLI entrypoint (compiles to `apps/api/dist/seed.js`) supporting `--reset`.

### Concurrency & idempotency rules

- Use a dedicated advisory lock key (e.g. `const SEED_LOCK_KEY = '4815162343'`, distinct from `MIGRATION_LOCK_KEY = '4815162342'`) via `pg_advisory_xact_lock($1::bigint)` inside `withTransaction(pool, ...)`.
- **Pre-compute all password hashes before acquiring a DB connection.**
- **Default mode (`reset: false`):** inside the locked transaction, check `SELECT EXISTS (SELECT 1 FROM games) AS seeded`. If `true`, return `{ seeded: false, games: 0, offers: 0, units: 0, users: 0, orders: 0 }` without modifying anything.
- **Reset mode (`reset: true`):**
  - **Safety guard:** CLI must check `APP_ENV` and exit non-zero with a clear message if `APP_ENV === 'production'` and `--reset` is passed.
  - Inside the locked transaction:
    ```sql
    TRUNCATE TABLE
      gift_claims,
      webhook_events,
      payments,
      player_offer_usage,
      units,
      orders,
      offers,
      games,
      sessions,
      users
    CASCADE;
    ```
    Then insert the fresh seed dataset.
- CLI (`apps/api/src/seed.ts`):
  - Validate `DATABASE_URL` (required) and `APP_ENV` (default `'local'`; refuse `--reset` when `'production'`).
  - Run `runMigrations(pool, migrationsDir, logger)` first (where `migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations')`), then `seedDatabase(pool, new SystemClock(), { reset, logger })`, log a summary line (counts only — never passwords), close pool, exit 0.
  - Add npm scripts:
    - `apps/api/package.json`: `"seed": "tsx --conditions=@dropvault/source --env-file-if-exists=../../.env src/seed.ts"`
    - root `package.json`: `"seed": "pnpm --filter @dropvault/api seed"`

### Seed dataset specification (all timestamps relative to a single `const now = clock.now()`)

Make the data deterministic (fixed valid UUIDs for users and games; deterministic offer/unit generation with a fixed seeded PRNG or deterministic formulas—no `Math.random()`) so re-seeds are reproducible and easy to debug:

1. **Users (6 accounts):**
   - `admin` (`role: 'admin'`, display name `Vault Operator`, password `admin1234`)
   - `player1` (`role: 'player'`, display name `Aria Vance`, password `player1234`)
   - `player2` (`role: 'player'`, display name `Kai Mercer`, password `player1234`)
   - `player3` (`role: 'player'`, display name `Nova Lin`, password `player1234`)
   - `player4` (`role: 'player'`, display name `Rook Sterling`, password `player1234`)
   - `player5` (`role: 'player'`, display name `Zara Kestrel`, password `player1234`)
   - Export `SEED_ACCOUNTS` metadata (username, displayName, role — **not** hashes) if helpful for tests.

2. **Games (3 games):**
   - `aether-rift` — `Aether Rift`
   - `iron-horizon` — `Iron Horizon`
   - `neon-drifters` — `Neon Drifters`

3. **Offers (150 total — 50 per game):**
   - Cover all **4 categories** (`currency_pack`, `skin`, `bundle`, `battle_pass`) evenly across all 3 games.
   - Mix both **`pooled`** (~105 offers, stock sizes from 25 to 5,000) and **`numbered`** (~45 offers, stock sizes from 10 to 300 — include at least one 300-serial legendary skin and several 25/50/100-serial drops; keep total seeded `units` rows around 2,500–4,500 so bulk insert stays fast < 250 ms).
   - Varied `price_cents` spanning `$1.99` (`199`) to `$99.99` (`9999`) and varied `per_player_limit` (`1` to `5`).
   - Realistic game-themed titles and concise descriptions (no "Offer #42" filler — combine game-specific themes, tiers, and item nouns so search and filters feel real).
   - Cover all **4 derived drop states**:
     - **Demo-opening `upcoming` drops (2 featured drops + ~22 other upcoming drops):**
       - Featured Drop #1: `Aether Rift` — numbered `skin` (e.g., *Astral Blade — Founder's Edition*, 100 serials, `$24.99`, limit `2`), `opens_at = now + 5 min`, `ends_at = now + 24 hours`.
       - Featured Drop #2: `Iron Horizon` — pooled `currency_pack` (e.g., *Titan Core 5,000 Vault Pack*, 2,500 units, `$49.99`, limit `3`), `opens_at = now + 15 min`, `ends_at = now + 24 hours`.
       - Remaining ~22 `upcoming` offers staggered from `now + 30 min` through `now + 7 days` (varied hours/minutes so the combined date+time range filter has plenty of test cases).
     - **`live` drops (~91 offers):**
       - `opens_at` staggered between `now - 48 hours` and `now - 10 min`, `ends_at` between `now + 6 hours` and `now + 7 days`.
       - `available_count = total_stock`, `reserved_count = 0`, `sold_count = 0`.
       - **Do not** create orders on live drops, so `player1`–`player5` start with 0 usage and full purchase limits on every live/upcoming drop during a demo.
     - **`sold_out` drops (15 offers — 5 per game, mix of pooled and numbered):**
       - Live window (`opens_at = now - 6 hours`, `ends_at = now + 18 hours`), small `total_stock` (2–4 units, `per_player_limit = 5`).
       - `available_count = 0`, `reserved_count = 0`, `sold_count = total_stock`.
       - Back **every single sold unit** with consistent historical rows:
         - Confirmed `orders` (buyer/recipient from `player1`–`player5`; include at least 1 gift order from `player1` to `player2` with a claimed `gift_claims` row so both buyer and recipient views have sample history), `created_at = opens_at + 5 min`, `expires_at = created_at + 7 min`, `confirmed_at = created_at + 1 min`, unique `receipt_id = 'rcpt_' + base64url(16 deterministic/random bytes)`, unique `idempotency_key`, and exact `serials` array for numbered offers (`NULL` for pooled).
         - Matching `payments` (`status = 'succeeded'`, `amount_cents = order.amount_cents`) and 1 `webhook_events` row (`event_type = 'payment.succeeded'`, `result = 'applied'`).
         - Matching `player_offer_usage` rows (`held = 0`, `purchased = sum of recipient's confirmed quantity on that offer`).
         - Matching `units` rows (`status = 'sold'`, `order_id = order.id`) for numbered `sold_out` offers.
     - **`ended` drops (20 offers):**
       - `opens_at` between `now - 14 days` and `now - 4 days`, `ends_at` between `now - 3 days` and `now - 1 hour`.
       - `available_count = total_stock`, `reserved_count = 0`, `sold_count = 0` (derives as `ended` because `now >= ends_at`).

### Bulk insert performance

Insert `offers`, `units`, `orders`, `payments`, `webhook_events`, `player_offer_usage`, and `gift_claims` using multi-row `UNNEST(...)` SQL statements (not one `INSERT` per row in a loop). Log the seed duration (`durationMs`) and counts on completion.

## 5. Wire seed into API boot (`apps/api/src/main.ts`)

Update `apps/api/src/main.ts` so boot order is:

1. `loadConfig()`
2. `createPool(config)`
3. `buildServer({ config, pool, clock, version })`
4. `await runMigrations(pool, migrationsDir, app.log)`
5. `await seedDatabase(pool, clock, { logger: app.log })`
6. `await app.listen({ host: '0.0.0.0', port: config.PORT })`

Verify `Dockerfile` does not need changes (`apps/api/dist` and `db` are already copied, and `WORKDIR /app`). Note that inside the container the seed CLI path is `node apps/api/dist/seed.js --reset`.

## 6. Update docs (`AGENTS.md`, `README.md`, `AI_LOG.md`)

- `AGENTS.md`: replace the "coming in step 2" re-seed line with:
  `- Re-seed: \`docker compose exec api node apps/api/dist/seed.js --reset\` (host: \`pnpm seed -- --reset\`)`
- `README.md`: replace `"Test logins: added with the seed in step 2."` with a concise table of the seeded accounts (`admin`, `player1`–`player5`, passwords, roles) and the re-seed command.
- `AI_LOG.md`: append this Step 2 prompt verbatim under a new section heading.

## 7. Tests to add (`apps/api/test/`)

1. **`password.test.ts`** (unit, no DB):
   - `hashPassword` returns `scrypt$...` format with unique salt on repeated calls.
   - `verifyPassword` returns `true` for the right password, `false` for a wrong password, and `false` (without throwing) for malformed/truncated stored strings.
2. **`schema.int.test.ts`** (integration against a unique temporary database, skipping cleanly only if `DATABASE_URL` is unset, dropping temp DB in `afterAll` — follow the pattern in `migrate.int.test.ts`):
   - Runs `runMigrations` against the real `db/migrations` directory.
   - Verifies DB backstop constraints reject invalid writes with the expected PG error codes (`23514` check violation, `23505` unique violation):
     - `offers`: broken counter sum (`available + reserved + sold != total_stock`), negative `available_count`, `ends_at <= opens_at`, `price_cents <= 0`.
     - `units`: `available` with non-null `order_id`, `reserved` with null `order_id`, duplicate `(offer_id, serial)`.
     - `orders`: `confirmed` with null `receipt_id`, `reserved` with null `receipt_id` (or non-null), `confirmed` with null `confirmed_at`, `expires_at <= created_at`, duplicate `(buyer_id, idempotency_key)`.
     - `player_offer_usage`: negative `held` or `purchased`.
     - `payments`: duplicate `order_id`.
     - `webhook_events`: invalid `result` value.
3. **`seed.int.test.ts`** (integration against a unique temporary database with a fixed `FakeClock`):
   - Runs `runMigrations` + `seedDatabase(testPool, fakeClock)`.
   - Asserts:
     - 6 users (`1` admin, `5` players) and `verifyPassword` succeeds for `admin` and `player1`.
     - 3 games, 150 offers, all 4 categories present, both `pooled` and `numbered` present.
     - Derived states at `fakeClock.now()`: `upcoming >= 20` (including exact drops opening at `+5 min` and `+15 min`), `live >= 80`, `sold_out === 15`, `ended === 20`.
     - Full cross-table invariant reconciliation query passes with **0 violations** across all 150 offers:
       - Every numbered offer has exact serials `1..total_stock`; pooled offers have 0 rows in `units`.
       - Numbered `units` status counts match `offers.available_count / reserved_count / sold_count`.
       - `offers.sold_count` matches `SUM(orders.quantity) WHERE status='confirmed'`; `offers.reserved_count` matches `SUM(orders.quantity) WHERE status='reserved'`.
       - `SUM(player_offer_usage.purchased)` matches `offers.sold_count`; `SUM(player_offer_usage.held)` matches `offers.reserved_count`.
       - Every confirmed order has a `succeeded` payment and at least one `webhook_events` row.
   - Asserts idempotency: second `seedDatabase(testPool, fakeClock)` returns `{ seeded: false }` and leaves counts/timestamps unchanged.
   - Asserts concurrent boot safety: on a second fresh temp DB (or after truncating), `Promise.all([seedDatabase(...), seedDatabase(...)])` both succeed — exactly one reports `seeded: true` and one reports `seeded: false`, with exact row counts.
   - Asserts `--reset` (`seedDatabase(testPool, laterClock, { reset: true })`) resets data and shifts featured drop `opens_at` to `laterClock.now() + 5 min` and `+15 min` with 0 invariant violations.

## 8. Verification (run all of it, report actual output)

```bash
# Static checks
pnpm typecheck
pnpm format:check
pnpm build

# Start stack fresh (wipe old pgdata volume once so boot migrations + seed run from scratch)
docker compose down -v
docker compose up --build -d --wait

# Verify boot migrations + seed via psql
docker compose exec -T postgres psql -U dropvault -d dropvault -c "SELECT version FROM schema_migrations;"
docker compose exec -T postgres psql -U dropvault -d dropvault -c "SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM games) AS games, (SELECT count(*) FROM offers) AS offers, (SELECT count(*) FROM units) AS units, (SELECT count(*) FROM orders) AS orders;"

# Verify API restart is a seed no-op (logs should show already seeded)
docker compose restart api
docker compose logs --tail=30 api

# Verify --reset CLI inside container and guard against APP_ENV=production
docker compose exec api node apps/api/dist/seed.js --reset
docker compose run --rm -e APP_ENV=production -e TEST_CONTROLS=false api node apps/api/dist/seed.js --reset  # must exit non-zero

# Verify proof smoke test and all unit + integration tests
docker compose --profile test run --rm proof-tests
set -a && source .env && set +a && pnpm test

# Hygiene
git status --porcelain
docker compose down
```

**Acceptance criteria:**
- Every command above passes as annotated.
- Seed completes well under 1 second (report measured `durationMs`).
- `pnpm typecheck && pnpm test && pnpm format:check` all pass with zero skipped integration tests.
- No files outside the scope of this prompt were modified.

## 9. Commits (in this order, conventional messages, no squash, no push)

1. `feat(shared): export core domain enum constants and zod schemas`
2. `feat(db): add initial PostgreSQL schema migration 0001_init.sql`
3. `feat(api): add scrypt password hashing helper`
4. `feat(api): add idempotent relative-time seed, boot hook and --reset CLI`
5. `test(api): add schema constraint and seed invariant integration tests`
6. `docs: update AGENTS.md, README.md and AI_LOG.md for step 2`

## 10. Explicitly out of scope (do not implement)

`ControllableClock` and `/__test/*` routes, login/logout/session HTTP routes, catalog HTTP endpoints, reserve/checkout/release/sweeper/webhook/refund/gift-claim logic, mock payment provider endpoints, Mantine/web UI changes, verify skill files, `DECISIONS.md`.

## 11. Final report format

1. **Files created / modified**, grouped by area.
2. **Commands run**, each with pass/fail and relevant output (including measured seed `durationMs` and DB row counts).
3. **Deviations** from this prompt, each with the reason.
4. **Open issues / risks** for step 3.
````

## Prompt 2

`/test-audit`
Return only a severity table (`Blocker`, `Risk`, `Minor`) and missing test cases if you find them

## Prompt 3

Address proposed fixes and add missing test cases

## Prompt 4

`/test-audit` 
Return only a severity table (`Blocker`, `Risk`, `Minor`) and missing test cases if you find them

## Prompt 5

`/goal`
Address proposed fixes and add missing test cases

After each fix and a new test case run `/test-audit` to make sure no new issue comes up.

## Conversation: DropVault Step 3 Api Core

### Prompt 1
````
[/goal](slashCommand;goal) 
# Prompt — DropVault Step 3: API Core (Clock, Auth & Sessions, Catalog, Admin Drop Creation)

> Copy everything below the line into the coding agent as one prompt. It is self-contained: the agent does not need the planning conversation.

---

You are implementing **step 3 (API core)** of **DropVault** in `/Users/admin/Projects/DropVault`. Steps 1 and 2 (workspace skeleton, Docker stack, `pg` pool, migration runner, `0001_init.sql`, scrypt password helper, idempotent seed, and hardening tests) are already committed on `main`. Read `AGENTS.md` first and follow every rule in it.

Your job in this step is:
1. `ControllableClock` (wired when `TEST_CONTROLS=true`)
2. Typed `AppError` + auth error codes
3. Session-cookie authentication (`login` / `logout` / `me`) and server-side RBAC (`requireAuth`, `requireRole`)
4. Public catalog & reference endpoints (`GET /api/games`, `GET /api/offers` with search + all combinable filters, `GET /api/offers/:id` with viewer-safe numbered unit grid + `myUsage`)
5. Admin drop creation & stock read (`POST /api/admin/offers`, `GET /api/admin/offers/:id/stock`) behind server-enforced `requireRole('admin')`
6. Unit + integration tests proving clock behavior, auth/session/RBAC security, every catalog filter, and admin drop creation.

No inventory reservations, checkouts, sweeper, webhooks, refunds, gift claims, or `/__test/*` routes yet (those are Step 4).

## 0. Ground rules for this task

- **Minimal, scoped diff.** Touch only the files listed in this prompt. Do not build Step 4+ reservation/payment/webhook/test-control endpoints or any web UI changes.
- **Time comes only from `Clock`, read once per request.** Never use SQL `now()` or `Date.now()` in route handlers, session checks, or derived `dropState` calculations.
- **No external I/O inside a DB transaction.** Keep transactions short (`READ COMMITTED`).
- **Never leak secrets, session tokens, password hashes, or other players' data.**
  - Store only `sha256(rawToken)` (`bytea`) in `sessions`. Never log raw tokens or passwords.
  - Add `'res.headers["set-cookie"]'` to pino `redact` in `server.ts`.
  - In `GET /api/offers/:id`, never expose `units.order_id` or another player's `buyer_id`/`recipient_id` — only expose the derived unit state (`available | reserved_by_others | reserved_by_me | sold`).
- **Config parity.** Every new env var goes into both `apps/api/src/config.ts` and `.env.example` (and `compose.yaml` if overridden) in the same change.
- **Verify before claiming.** Run every command in §9 and report real output.
- **Stop when stuck.** If the same issue fails twice or a requirement conflicts with existing code, stop and report.
- **Real commit history.** Make small conventional commits as listed in §10. Do not squash, do not push.

## 1. Shared schemas & error codes (`packages/shared/src/index.ts`)

Keep all existing exports unchanged and add:

### Expanded `ErrorCode` & `ErrorBody`
Add to `ErrorCode` (and the `ErrorBody.shape.code` enum):
- `UNAUTHORIZED: 'UNAUTHORIZED'`
- `FORBIDDEN: 'FORBIDDEN'`
- `INVALID_CREDENTIALS: 'INVALID_CREDENTIALS'`

### Auth DTOs
- `AuthUser`: `{ id: z.string().uuid(), username: z.string(), displayName: z.string(), role: UserRoleSchema }`
- `LoginRequest`: `{ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(128) }`
- `AuthResponse`: `{ user: AuthUser }`

### Games & Catalog DTOs
- `GameDto`: `{ id: z.string().uuid(), slug: z.string(), name: z.string() }`
- `GamesResponse`: `{ games: z.array(GameDto), categories: z.array(CategorySchema) }`
- `CatalogSort`: `'opens_at_asc' | 'opens_at_desc' | 'price_asc' | 'price_desc'` (`CatalogSortSchema`)
- `CatalogQuery`: zod schema for `GET /api/offers` query params:
  - Support both comma-separated (`?game=a,b`) and repeated (`?game=a&game=b`) multi-select values via a small reusable preprocessor helper for `game`, `category`, and `state`:
    - `q`: optional trimmed string (empty string treated as `undefined`, max 100 chars)
    - `game`: optional array of non-empty game slug strings
    - `category`: optional array of `CategorySchema`
    - `state`: optional array of `DropStateSchema`
    - `minPriceCents`: optional coerced int `>= 0`
    - `maxPriceCents`: optional coerced int `>= 0`
    - `opensFrom`: optional `z.string().datetime({ offset: true })`
    - `opensTo`: optional `z.string().datetime({ offset: true })`
    - `sort`: `CatalogSortSchema.default('opens_at_asc')`
    - `page`: coerced int `>= 1`, default `1`
    - `pageSize`: coerced int `1..100`, default `24`
  - `.superRefine`:
    - if both `minPriceCents` and `maxPriceCents` are set and `minPriceCents > maxPriceCents` → validation issue on `maxPriceCents`
    - if both `opensFrom` and `opensTo` are set and `Date.parse(opensFrom) > Date.parse(opensTo)` → validation issue on `opensTo`
- `OfferSummaryDto`:
  ```ts
  {
    id: uuid,
    gameId: uuid,
    gameSlug: string,
    gameName: string,
    title: string,
    description: string,
    category: CategorySchema,
    priceCents: int > 0,
    stockType: StockTypeSchema,
    totalStock: int > 0,
    availableCount: int >= 0,
    reservedCount: int >= 0,
    soldCount: int >= 0,
    perPlayerLimit: int >= 1,
    opensAt: iso datetime,
    endsAt: iso datetime,
    dropState: DropStateSchema,
  }
  ```
- `CatalogResponse`:
  `{ items: z.array(OfferSummaryDto), total: z.number().int().nonnegative(), page: z.number().int().positive(), pageSize: z.number().int().positive(), serverTime: z.string().datetime() }`
- `UnitGridState`: `'available' | 'reserved_by_others' | 'reserved_by_me' | 'sold'` (`UnitGridStateSchema`)
- `OfferUnitDto`: `{ serial: z.number().int().positive(), state: UnitGridStateSchema }`
- `PlayerOfferUsageDto`: `{ held: z.number().int().nonnegative(), purchased: z.number().int().nonnegative(), remainingLimit: z.number().int().nonnegative() }`
- `OfferDetailResponse`:
  `{ offer: OfferSummaryDto, units: z.array(OfferUnitDto), myUsage: PlayerOfferUsageDto.nullable(), serverTime: z.string().datetime() }`

### Admin Offer DTOs
- `CreateOfferRequest`:
  ```ts
  {
    gameId: z.string().uuid(),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(2000).default(''),
    category: CategorySchema,
    priceCents: z.number().int().positive(),
    stockType: StockTypeSchema,
    totalStock: z.number().int().positive(),
    perPlayerLimit: z.number().int().positive(),
    opensAt: z.string().datetime({ offset: true }),
    endsAt: z.string().datetime({ offset: true }),
  }
  ```
  with `.superRefine`:
  - `Date.parse(endsAt) > Date.parse(opensAt)` (else issue on `endsAt`)
  - cap `totalStock`: `<= 100_000` for `pooled`, `<= 10_000` for `numbered` (prevents accidental multi-million row inserts in a single request).
- `OfferStockResponse`:
  `{ offerId: z.string().uuid(), stockType: StockTypeSchema, total: int, available: int, reserved: int, sold: int, dropState: DropStateSchema, serverTime: z.string().datetime() }`

## 2. Config & `ControllableClock`

### `apps/api/src/config.ts` & `.env.example`
- Add `SESSION_TTL_HOURS: z.coerce.number().int().positive().default(24)` to `EnvSchema`.
- Add `SESSION_TTL_HOURS=24` (with a one-line comment) to `.env.example` and pass `SESSION_TTL_HOURS: ${SESSION_TTL_HOURS:-24}` in `compose.yaml` under `api.environment`.
- Update any test `makeConfig()` fixtures (`health.test.ts`, `errors.test.ts`, etc.) to include `SESSION_TTL_HOURS: 24`.

### `apps/api/src/clock.ts`
- Keep `Clock` (`now(): Date`, `offsetMs(): number`) and `SystemClock`.
- Add `ControllableClock implements Clock`:
  - `private _offsetMs = 0;`
  - `now(): Date` → `new Date(Date.now() + this._offsetMs)`
  - `offsetMs(): number` → `this._offsetMs`
  - `advance(ms: number): void` — throws `RangeError` unless `Number.isSafeInteger(ms) && ms > 0`; adds `ms` to `_offsetMs`.
  - `reset(): void` — sets `_offsetMs = 0`.
- Update `apps/api/src/main.ts` to instantiate `const clock = config.TEST_CONTROLS ? new ControllableClock() : new SystemClock();`.

## 3. Typed HTTP errors (`apps/api/src/http/errors.ts`)

- Export `AppError extends Error`:
  ```ts
  export class AppError extends Error {
    readonly statusCode: number;
    readonly code: ErrorCode;
    constructor(statusCode: number, code: ErrorCode, message: string) {
      super(message);
      this.name = 'AppError';
      this.statusCode = statusCode;
      this.code = code;
    }
  }
  ```
- In `app.setErrorHandler`:
  - If `err instanceof AppError`, return `sendError(reply, req.id, err.statusCode, err.code, err.message)`.
  - Keep existing `ZodError` / Fastify validation → `400 VALIDATION_FAILED`, PG busy/timeout → `503 SERVER_BUSY` + `Retry-After: 1`, fallback → `500 INTERNAL`.

## 4. Auth, sessions & server-side RBAC (`apps/api/src/auth/` + `apps/api/src/routes/auth.ts`)

Add `@fastify/cookie` to `apps/api/package.json` (`pnpm --filter @dropvault/api add @fastify/cookie`).

### `apps/api/src/auth/sessions.ts`
- Export `SESSION_COOKIE_NAME = 'dv_session'`.
- Export `hashSessionToken(rawToken: string): Buffer` (`createHash('sha256').update(rawToken, 'utf8').digest()`).
- Export `createSession(pool: pg.Pool, clock: Clock, userId: string, ttlHours: number): Promise<{ rawToken: string; expiresAt: Date }>`:
  - Reads `const now = clock.now()` once.
  - `rawToken = randomBytes(32).toString('base64url')`.
  - `expiresAt = new Date(now.getTime() + ttlHours * 3_600_000)`.
  - Inserts `(hashSessionToken(rawToken), userId, expiresAt)` into `sessions`.
  - Returns `{ rawToken, expiresAt }`.
- Export `resolveSession(pool: pg.Pool, clock: Clock, rawToken: string): Promise<AuthUser | null>`:
  - Reads `const now = clock.now()` once.
  - Queries:
    ```sql
    SELECT u.id, u.username, u.display_name, u.role
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = $1 AND s.expires_at > $2
    ```
  - Maps to `AuthUser | null`.
- Export `deleteSession(pool: pg.Pool, rawToken: string): Promise<void>`:
  - `DELETE FROM sessions WHERE token_hash = $1`.

### `apps/api/src/auth/middleware.ts`
- Augment `fastify`'s `FastifyRequest` with `user: AuthUser | null`.
- Register request decorator `app.decorateRequest('user', null)` and a `preHandler` hook (for `/api/*` routes, skipping `/api/health` and `/api/games` so unauthenticated reference/health calls don't hit the `sessions` table needlessly) that reads `req.cookies[SESSION_COOKIE_NAME]`, resolves the session via `resolveSession(pool, clock, rawToken)`, and sets `req.user`.
- Export `requireAuth(req: FastifyRequest): Promise<void>`:
  - Throws `new AppError(401, ErrorCode.UNAUTHORIZED, 'Authentication required')` if `!req.user`.
- Export `requireRole(role: UserRole)`: returns a Fastify `preHandler`:
  - Throws `401 UNAUTHORIZED` if `!req.user`.
  - Throws `403 FORBIDDEN` (`'Insufficient permissions'`) if `req.user.role !== role`.

### `apps/api/src/routes/auth.ts`
Cookie options helper:
- `{ httpOnly: true, sameSite: 'lax', path: '/', secure: config.PUBLIC_APP_URL.startsWith('https://'), maxAge: config.SESSION_TTL_HOURS * 3600 }`

Endpoints:
1. `POST /api/auth/login`
   - Parse body with `LoginRequest`.
   - Look up user `SELECT id, username, display_name, password_hash, role FROM users WHERE username = $1`.
   - If not found, still run `verifyPassword(password, DUMMY_SCRYPT_HASH)` (valid format dummy hash constant) before throwing `new AppError(401, ErrorCode.INVALID_CREDENTIALS, 'Invalid username or password')` so response timing doesn't reveal valid usernames.
   - Verify password with `verifyPassword(password, user.password_hash)`; on mismatch throw `401 INVALID_CREDENTIALS`.
   - Create session via `createSession(pool, clock, user.id, config.SESSION_TTL_HOURS)`, set cookie `SESSION_COOKIE_NAME`, log `req.log.info({ event: 'auth.login', userId: user.id, role: user.role }, 'User logged in')`.
   - Return `200` `AuthResponse` (`{ user: { id, username, displayName, role } }`).
2. `POST /api/auth/logout`
   - If cookie present, call `deleteSession(pool, rawToken)`.
   - Clear cookie `reply.clearCookie(SESSION_COOKIE_NAME, { path: '/', httpOnly: true, sameSite: 'lax', secure: ... })`.
   - Return `204`.
3. `GET /api/auth/me` (`preHandler: requireAuth`)
   - Return `200` `AuthResponse` (`{ user: req.user! }`).

## 5. Catalog & games endpoints (`apps/api/src/routes/catalog.ts`)

### Derived `dropState` helper
Keep one single pure helper (`deriveDropState(offer, now)`) matching the SQL `CASE` expression:
- `now < opensAt` → `'upcoming'`
- `now >= endsAt` → `'ended'`
- `availableCount === 0` → `'sold_out'`
- else → `'live'`

### Endpoints
1. `GET /api/games`
   - Sets `reply.header('Cache-Control', 'public, max-age=300')` (matches D6 in `DECISIONS` — update `server.ts` `onSend` hook so it sets `Cache-Control: no-store` on `/api/*` only when `reply.getHeader('cache-control') === undefined`).
   - Queries `SELECT id, slug, name FROM games ORDER BY name ASC`.
   - Returns `200` `GamesResponse` (`{ games, categories: Object.values(Category) }`).

2. `GET /api/offers`
   - Parse `req.query` with `CatalogQuery`.
   - Read `const now = clock.now()` **once**.
   - Build parameterized `WHERE` clauses safely (zero string interpolation of user values):
     - `q`: escape `\`, `%`, `_` (`q.replace(/[\\%_]/g, '\\$&')`) and match `(o.title ILIKE $p ESCAPE '\' OR o.description ILIKE $p ESCAPE '\' OR g.name ILIKE $p ESCAPE '\')`.
     - `game`: `g.slug = ANY($p::text[])`
     - `category`: `o.category = ANY($p::category[])`
     - `minPriceCents`: `o.price_cents >= $p`
     - `maxPriceCents`: `o.price_cents <= $p`
     - `opensFrom`: `o.opens_at >= $p::timestamptz`
     - `opensTo`: `o.opens_at <= $p::timestamptz`
     - `state`:
       ```sql
       (CASE
         WHEN $1::timestamptz < o.opens_at THEN 'upcoming'
         WHEN $1::timestamptz >= o.ends_at THEN 'ended'
         WHEN o.available_count = 0 THEN 'sold_out'
         ELSE 'live'
       END) = ANY($p::text[])
       ```
   - Sort mapping (strict allowlist `switch` on validated `sort` enum, never interpolated):
     - `opens_at_asc` → `ORDER BY o.opens_at ASC, o.id ASC`
     - `opens_at_desc` → `ORDER BY o.opens_at DESC, o.id ASC`
     - `price_asc` → `ORDER BY o.price_cents ASC, o.opens_at ASC, o.id ASC`
     - `price_desc` → `ORDER BY o.price_cents DESC, o.opens_at ASC, o.id ASC`
   - Run parameterized `COUNT(*)` query + paginated `SELECT` (`LIMIT $limit OFFSET $offset`) using the same `now` parameter.
   - Return `200` `CatalogResponse` with `serverTime: now.toISOString()`.

3. `GET /api/offers/:id`
   - Validate `:id` with `z.string().uuid()` (`400 VALIDATION_FAILED` if invalid UUID).
   - Read `const now = clock.now()` **once**.
   - Fetch offer joined with `games`; if missing throw `new AppError(404, ErrorCode.NOT_FOUND, 'Offer not found')`.
   - If `stock_type === 'numbered'`, query units:
     ```sql
     SELECT
       u.serial,
       CASE
         WHEN u.status = 'available' THEN 'available'
         WHEN u.status = 'sold' THEN 'sold'
         WHEN o.buyer_id = $2 THEN 'reserved_by_me'
         ELSE 'reserved_by_others'
       END AS state
     FROM units u
     LEFT JOIN orders o ON o.id = u.order_id
     WHERE u.offer_id = $1
     ORDER BY u.serial ASC
     ```
     (pass `$2 = req.user?.id ?? null`; in SQL `buyer_id = NULL` is unknown/false so anonymous viewers always see `'reserved_by_others'`).
   - If `req.user` is present, fetch `SELECT held, purchased FROM player_offer_usage WHERE offer_id = $1 AND player_id = $2` and compute `myUsage = { held, purchased, remainingLimit: Math.max(0, offer.perPlayerLimit - held - purchased) }`; else `myUsage = null`.
   - Return `200` `OfferDetailResponse`.

## 6. Admin drop creation & stock read (`apps/api/src/routes/admin.ts`)

All routes under `/api/admin/*` must enforce `preHandler: requireRole(UserRole.ADMIN)` on the server.

1. `POST /api/admin/offers`
   - Parse body with `CreateOfferRequest`.
   - Read `const now = clock.now()` **once**.
   - Inside `withTransaction(pool, ...)`:
     - Verify `gameId` exists (`SELECT id, slug, name FROM games WHERE id = $1`); if missing throw `new AppError(400, ErrorCode.VALIDATION_FAILED, 'Unknown gameId')`.
     - Insert into `offers` with `id = randomUUID()`, `available_count = totalStock`, `reserved_count = 0`, `sold_count = 0`, `created_at = now`.
     - If `stockType === 'numbered'`, bulk insert serials in one SQL statement:
       ```sql
       INSERT INTO units (offer_id, serial, status, order_id)
       SELECT $1, gs, 'available'::unit_status, NULL
       FROM generate_series(1, $2::int) AS gs
       ```
   - Log `{ event: 'admin.offer_created', offerId, gameId, stockType, totalStock, actorId: req.user!.id }`.
   - Return `201` `OfferSummaryDto`.

2. `GET /api/admin/offers/:id/stock`
   - Validate `:id` as UUID.
   - Read `const now = clock.now()` **once**.
   - Select offer counters (`id, stock_type, total_stock, available_count, reserved_count, sold_count, opens_at, ends_at`); if missing throw `404 NOT_FOUND`.
   - Return `200` `OfferStockResponse`. (Reconciliation diff badge will be added in Step 4 alongside `/__test/invariants/:offerId`.)

## 7. Server wiring (`apps/api/src/http/server.ts`)

- Register `@fastify/cookie`.
- Add `'res.headers["set-cookie"]'` to pino `redact`.
- Update the `onSend` hook so `/api/*` defaults to `Cache-Control: no-store` only if no `Cache-Control` header was explicitly set by the route (so `GET /api/games` keeps `public, max-age=300` while all other `/api/*` routes get `no-store`).
- Register session attachment hook + `authRoutes`, `catalogRoutes`, `adminRoutes`.

## 8. Tests to add (`apps/api/test/`)

Follow existing test conventions (`fastify.inject`, isolated temp DB per integration test file skipped only when `DATABASE_URL` is unset, dropped in `afterAll`).

1. **`clock.test.ts`** (unit):
   - `SystemClock.offsetMs()` is `0`.
   - `ControllableClock` starts at offset `0`, `advance(60_000)` shifts `now()` by `+60_000` ms and `offsetMs()` returns `60_000`, repeated advances accumulate, `reset()` returns offset to `0`.
   - `advance(0)`, `advance(-1000)`, `advance(1.5)`, `advance(NaN)` all throw `RangeError`.

2. **`auth.int.test.ts`** (integration against migrated + seeded temp DB):
   - Login as `player1` with correct password → `200`, `AuthResponse`, `Set-Cookie: dv_session=...` with `HttpOnly`, `SameSite=Lax`, `Path=/`; `GET /api/auth/me` with that cookie → `200` returning `player1`.
   - Login with wrong password → `401 INVALID_CREDENTIALS`, no cookie set.
   - Login with unknown username → `401 INVALID_CREDENTIALS` (identical error code/message as wrong password).
   - `GET /api/auth/me` without cookie or with bogus cookie → `401 UNAUTHORIZED`.
   - Session expiry respects `Clock`: advancing `ControllableClock` past `SESSION_TTL_HOURS` makes `GET /api/auth/me` return `401 UNAUTHORIZED`.
   - `POST /api/auth/logout` deletes session row and clears cookie; reusing the old cookie returns `401 UNAUTHORIZED`.
   - Pino redaction check (via `loggerStream`): neither the plaintext password nor the raw session cookie token appears in log output during login/me/logout.

3. **`catalog.int.test.ts`** (integration against migrated + seeded temp DB with a deterministic `ControllableClock`):
   - `GET /api/games` → `200`, 3 games + 4 categories, `Cache-Control: public, max-age=300`.
   - `GET /api/offers` (unfiltered) → `200`, `total === 150`, `Cache-Control: no-store`, response validates against `CatalogResponse`.
   - Filter by multi-select `game` (both `?game=aether-rift,iron-horizon` and `?game=aether-rift&game=iron-horizon`) → `total === 100`, every item belongs to those 2 games.
   - Filter by `category=skin`, `minPriceCents`/`maxPriceCents`, `state=upcoming`, `state=live,sold_out`, `opensFrom`/`opensTo` (narrows down to the `+5m` and `+15m` featured drops), and `q` search (including special `%` / `_` characters safely escaped).
   - Combined filters (e.g. `game` + `category` + `state` + `minPriceCents` + `opensFrom/To`) work together accurately.
   - Invalid filter ranges (`minPriceCents > maxPriceCents`, `opensFrom > opensTo`) → `400 VALIDATION_FAILED`.
   - Derived `dropState` reacts to `Clock`: advancing `ControllableClock` by `+6 min` flips the `+5 min` featured drop from `upcoming` to `live` without any DB write!
   - `GET /api/offers/:id`:
     - Pooled offer returns `units: []`.
     - Numbered offer returns ordered serials `1..totalStock`; verify a reserved unit shows `'reserved_by_me'` for its buyer, `'reserved_by_others'` for another player and anonymous viewers, and zero `orderId`/`buyerId` leakage in the JSON payload.
     - Authenticated viewer gets accurate `myUsage` (`held`, `purchased`, `remainingLimit`); anonymous viewer gets `myUsage: null`.
     - Invalid UUID → `400 VALIDATION_FAILED`; unknown UUID → `404 NOT_FOUND`.

4. **`admin-offers.int.test.ts`** (integration against migrated + seeded temp DB):
   - Anonymous `POST /api/admin/offers` and `GET /api/admin/offers/:id/stock` → `401 UNAUTHORIZED`.
   - Logged-in `player1` calling `POST /api/admin/offers` and `GET /api/admin/offers/:id/stock` → `403 FORBIDDEN`.
   - Logged-in `admin` creating a **pooled** drop → `201`, 0 rows in `units`, visible in `GET /api/offers/:id` and `GET /api/admin/offers/:id/stock`.
   - Logged-in `admin` creating a **numbered** drop (`totalStock: 25`) → `201`, 25 `available` rows (`#1..#25`) in `units`, visible in `GET /api/offers/:id` with 25 `available` units.
   - Invalid payloads (`endsAt <= opensAt`, unknown `gameId`, `totalStock <= 0`, numbered `totalStock > 10_000`) → `400 VALIDATION_FAILED`.

## 9. Verification (run all of it, report actual output)

```bash
# Static checks
pnpm typecheck
pnpm format:check
pnpm build

# Bring up stack with updated image
docker compose up --build -d --wait

# Quick live smoke checks against http://localhost:8080
curl -fsSI http://localhost:8080/api/games | grep -i 'cache-control: public, max-age=300'
curl -fsS 'http://localhost:8080/api/offers?state=upcoming&pageSize=5' | head -c 500
# Player login + me + forbidden admin check
curl -fsS -c /tmp/dv_player.cookies -H 'content-type: application/json' \
  -d '{"username":"player1","password":"player1234"}' http://localhost:8080/api/auth/login
curl -fsS -b /tmp/dv_player.cookies http://localhost:8080/api/auth/me
curl -s -o /dev/null -w '%{http_code}\n' -b /tmp/dv_player.cookies \
  -X POST -H 'content-type: application/json' -d '{}' http://localhost:8080/api/admin/offers   # 403
rm -f /tmp/dv_player.cookies

# Proof smoke test + full unit/integration test suite (with DATABASE_URL loaded)
docker compose --profile test run --rm proof-tests
set -a && source .env && set +a && pnpm test

# Hygiene
git status --porcelain
docker compose down
```

**Acceptance criteria:**
- Every command above passes as annotated.
- `pnpm typecheck && pnpm test && pnpm format:check` all pass with zero skipped integration tests.
- No files outside the scope of this prompt were modified.
- Preserve existing entries in `AI_LOG.md` and append this Step 3 prompt verbatim at the end.

## 10. Commits (in this order, conventional messages, no squash, no push)

1. `feat(shared): add auth, catalog, offer detail and admin offer DTO schemas`
2. `feat(api): add ControllableClock, AppError and SESSION_TTL_HOURS config`
3. `feat(api): add session-cookie auth and server-side role middleware`
4. `feat(api): add games and combinable catalog/offer read endpoints`
5. `feat(api): add admin-protected drop creation and stock endpoints`
6. `test(api): add clock, auth, catalog and admin drop integration tests`
7. `docs: append step 3 prompt to AI_LOG.md`

## 11. Explicitly out of scope (do not implement)

Reserve endpoint (`POST /api/offers/:id/reserve`), checkout, release, sweeper / `sweepNow()`, payment webhooks, auto-refund job, My purchases, receipts, gift claim endpoints, `/__test/*` endpoints, admin orders list / webhook history / reconcile diff, mock payment provider routes, web UI changes beyond existing health skeleton, verify skill files, `DECISIONS.md`.

## 12. Final report format

1. **Files created / modified**, grouped by area.
2. **Commands run**, each with pass/fail and relevant output.
3. **Deviations** from this prompt, each with the reason.
4. **Open issues / risks** for step 4.
````

### Prompt 2
Validate the implementation `/test-audit`

### Prompt 3
Address proposed fixes and add missing test cases

### Prompt 4
`/test-audit`
Return only a severity table (`Blocker`, `Risk`, `Minor`) and missing test cases if you find them

### Prompt 5
Address proposed fixes and add missing test cases

### Prompt 6
`/test-audit`
Return only a severity table (`Blocker`, `Risk`, `Minor`) and missing test cases if you find them

### Prompt 7
`/goal` Address proposed fixes and add missing test cases

After each fix and a new test case run test-audit to make sure no new issue comes up.

## DropVault Pre-Step 4 Hardening Prompt

### Prompt 1
````
[/goal](slashCommand;goal) 
# DropVault — Pre-Step-4 Hardening Prompt (Adversarial Review Fixes)

Read `AGENTS.md` first and inspect the current working tree (`git status`, `git diff`) before editing any files.

Address all findings from the Step 1–3 adversarial review below before moving on to Step 4. Keep diffs focused and minimal, add regression tests for every fix, never weaken existing assertions, and commit changes with clean conventional commit messages (no squashing).

---

## 1. Blockers (Must Fix First)

### 1.1 Attach `pool.on('error', ...)` to prevent process crashes on idle DB disconnects
- **Files:** `apps/api/src/db/pool.ts`, `apps/api/src/main.ts`
- **Requirement:**
  - Extend `createPool(config, options?)` (keeping backward compatibility for callers that pass only `config`) to accept an optional `onError?: (err: Error) => void` callback.
  - Attach `pool.on('error', ...)` inside `createPool()` so an idle client disconnect (Postgres restart, `pg_terminate_backend`, TCP drop) never triggers an uncaught Node `EventEmitter` crash. Default to `console.error` (or a no-op/safe fallback) when `onError` is omitted.
  - In `apps/api/src/main.ts`, wire `pool.on('error', (err) => app.log.error({ err }, 'Idle PostgreSQL client error'))` (or pass a logger bridge into `createPool` once `app` exists, replacing/forwarding to `app.log.error`).
- **Test:** Add a unit test verifying that emitting `'error'` on the pool returned by `createPool` does not throw an uncaught error and invokes the `onError` callback.

### 1.2 Destroy poisoned DB clients when `ROLLBACK` or `pg_advisory_unlock` fails
- **Files:** `apps/api/src/db/pool.ts`, `apps/api/src/db/migrate.ts`
- **Requirement:**
  - In `withTransaction()` (`apps/api/src/db/pool.ts`), track `let destroyClient = false`. If `client.query('ROLLBACK')` rejects in the `catch` block, set `destroyClient = true`, and call `client.release(destroyClient)` in `finally` so `pg.Pool` discards broken or stuck-in-tx (`25P02`) connections instead of handing them to the next request.
  - In `runMigrations()` (`apps/api/src/db/migrate.ts`), track `let destroyClient = false`. Set `destroyClient = true` if either a migration `ROLLBACK` fails or `SELECT pg_advisory_unlock(...)` fails in `finally`, and call `client.release(destroyClient)` so a session-level advisory lock can never remain stuck on a pooled connection.
- **Test:** Add unit tests (with a mocked `pg.Pool` / `pg.PoolClient`) covering:
  - `withTransaction`: normal commit → `release(false)` / `release()`; `fn` throws + `ROLLBACK` succeeds → `release(false)`; `fn` throws + `ROLLBACK` rejects → `release(true)` and original error rethrown.
  - `runMigrations`: `pg_advisory_unlock` failure → `release(true)`.

### 1.3 Clean working tree, `AI_LOG.md`, and `pnpm format:check`
- **Files:** `55e2347b-e699-447a-a76d-5f7c2672c4f0.history.md` (untracked), `AI_LOG.md`
- **Requirement:**
  - Delete the untracked `55e2347b-e699-447a-a76d-5f7c2672c4f0.history.md` file in the repo root (it currently breaks `pnpm format:check`).
  - Clean up the uncommitted edit in `AI_LOG.md` that contains a machine-local `file:///Users/admin/Projects/DropVault/...` link and duplicates the Step 3 prompt already committed in `3cee41a`. Follow `AGENTS.md` §10: keep only verbatim main prompts in chronological order, and append this prompt verbatim at the end.

---

## 2. Risks

### 2.1 Map Fastify client parse errors (`4xx`) to `ErrorCode.VALIDATION_FAILED`, not `500 INTERNAL`
- **Files:** `apps/api/src/http/errors.ts`, `apps/api/test/errors.test.ts`
- **Requirement:**
  - In `registerErrorHandlers()` (`setErrorHandler`), handle Fastify client-side request/body-parse errors where `err.statusCode` is a `4xx` (e.g., `FST_ERR_CTP_INVALID_JSON_BODY` `400`, `FST_ERR_CTP_EMPTY_JSON_BODY` `400`, `FST_ERR_CTP_INVALID_MEDIA_TYPE` `415`, `FST_ERR_CTP_BODY_TOO_LARGE` `413`) by returning `{ code: ErrorCode.VALIDATION_FAILED, message, requestId }` with the `4xx` status code (not `500 INTERNAL`) and without logging them as unhandled `error`s.
  - Ensure `sendError()` unconditionally sets `reply.header('Cache-Control', 'no-store')` so no error response can ever inherit a cacheable `Cache-Control` header.
- **Test:** In `apps/api/test/errors.test.ts`, add tests sending:
  - malformed JSON (`"{bad"`) with `Content-Type: application/json` → `400 VALIDATION_FAILED`, `Cache-Control: no-store`,
  - empty body with `Content-Type: application/json` → `400 VALIDATION_FAILED`,
  - unsupported `Content-Type: text/plain` on a JSON POST route → `415 VALIDATION_FAILED` (not `500`).

### 2.2 Bound integer DTO fields to prevent PostgreSQL `int4`/`int8` overflow (`500 INTERNAL`)
- **Files:** `packages/shared/src/index.ts`, `apps/api/test/shared.test.ts`, `apps/api/test/catalog.int.test.ts`, `apps/api/test/admin-offers.int.test.ts`
- **Requirement:**
  - Define `PG_INT4_MAX = 2_147_483_647` (internal constant in `packages/shared/src/index.ts`).
  - In `CatalogQuery`:
    - Cap `minPriceCents` and `maxPriceCents` at `.max(PG_INT4_MAX)`.
    - Cap `page` at `.max(100_000)` so `(page - 1) * pageSize` is always a safe integer well within Postgres bounds.
  - In `CreateOfferRequest`:
    - Cap `priceCents` at `.max(10_000_000)` (\$100,000 max per unit).
    - Cap `perPlayerLimit` at `.max(100_000)`.
    - In `.superRefine`, verify `val.priceCents * Math.min(val.perPlayerLimit, val.totalStock) <= PG_INT4_MAX` so a valid reservation in Step 4 can never overflow `orders.amount_cents` (`int4`).
- **Test:**
  - Unit tests in `apps/api/test/shared.test.ts` rejecting out-of-range `minPriceCents`, `maxPriceCents`, `page`, `priceCents`, `perPlayerLimit`, and `priceCents * min(perPlayerLimit, totalStock) > PG_INT4_MAX`.
  - Integration checks in `catalog.int.test.ts` (`minPriceCents=3000000000`, `page=10000000000000000` → `400 VALIDATION_FAILED`) and `admin-offers.int.test.ts` (`priceCents: 3000000000`, `perPlayerLimit: 3000000000` → `400 VALIDATION_FAILED`).

### 2.3 Never cache error responses from `GET /api/games`
- **Files:** `apps/api/src/routes/catalog.ts`, `apps/api/test/catalog.int.test.ts` (or `apps/api/test/errors.test.ts`)
- **Requirement:**
  - In `GET /api/games`, move `reply.header('Cache-Control', 'public, max-age=300')` to *after* `await pool.query(...)` succeeds (in addition to `sendError()` forcing `Cache-Control: no-store`).
- **Test:** Add a test using a failing/busy mock pool on `GET /api/games` proving that `503 SERVER_BUSY` and `500 INTERNAL` return `Cache-Control: no-store` (never `public, max-age=300`).

### 2.4 Gate boot-time auto-seed against `APP_ENV=production`
- **Files:** `apps/api/src/main.ts`
- **Requirement:**
  - Run `await seedDatabase(pool, clock, { logger: app.log })` in `apps/api/src/main.ts` only when `config.APP_ENV !== 'production'`, so booting against a fresh production database never silently inserts default weak credentials (`admin`/`admin1234`, `player1..5`/`player1234`).
  - Keep `runMigrations()` running in all environments.

---

## 3. Minors

### 3.1 Consistent pathname matching for `/api` and `/__test`
- **Files:** `apps/api/src/http/paths.ts` (small helper, or inline export from `errors.ts`/`server.ts`), `apps/api/src/http/server.ts`, `apps/api/src/http/errors.ts`, `apps/api/src/auth/middleware.ts`, `apps/api/test/health.test.ts`
- **Requirement:**
  - Extract a tiny helper (`getPathname(url)` / `isApiOrTestPath(url)`) that strips query strings (`url.split('?')[0]`) and matches exact segment boundaries (`/api`, `/api/...`, `/__test`, `/__test/...`).
  - Use it in `server.ts` (`onSend` default `Cache-Control: no-store`), `middleware.ts` (session hook only on `/api` / `/api/...`, skipping `/api/health` and `/api/games`), and `errors.ts` (`setNotFoundHandler` SPA fallback skips `/api`, `/api/...`, `/__test`, `/__test/...` while allowing SPA routes like `/api-status`).
- **Test:** In `apps/api/test/health.test.ts`, assert:
  - `GET /api?probe=1` returns `404` with `Cache-Control: no-store`,
  - `GET /api-status` with `Accept: text/html` returns SPA `index.html` (`200`),
  - `GET /__test/missing` with `Accept: text/html` returns `404` JSON with `Cache-Control: no-store`.

### 3.2 Avoid redundant `scrypt` hashing in `seedDatabase` when already seeded
- **Files:** `apps/api/src/db/seed.ts`
- **Requirement:**
  - When `!reset`, perform a fast pre-check `SELECT EXISTS (SELECT 1 FROM games) AS seeded` before computing the 6 `scrypt` password hashes and building the in-memory dataset.
  - Keep the authoritative `SELECT EXISTS (SELECT 1 FROM games)` check inside the `pg_advisory_xact_lock` transaction so concurrent first-boot invocations remain completely race-free.

### 3.3 Revoke prior session on re-login
- **Files:** `apps/api/src/routes/auth.ts`, `apps/api/test/auth.int.test.ts`
- **Requirement:**
  - In `POST /api/auth/login`, after credentials are verified and before/while issuing the new session, if `req.cookies[SESSION_COOKIE_NAME]` is a non-empty string, delete that prior session hash via `deleteSession(pool, previousToken)`.
- **Test:** In `apps/api/test/auth.int.test.ts`, log in as `admin`, then log in as `player1` while sending `admin`'s session cookie on the login request; verify `player1`'s new cookie works and `admin`'s old cookie now returns `401 UNAUTHORIZED` and its row is deleted from `sessions`.

---

## 4. Verification & Commits

1. Run full local verification gates (with Postgres running so all integration tests execute — zero skipped DB tests):
   - `pnpm typecheck`
   - `REQUIRE_DB=true pnpm test`
   - `pnpm format:check`
2. Verify `git status` is clean (no untracked temp/history files).
3. Commit in logical, conventional commits (e.g., `fix(api): harden pg pool error handling and client release`, `fix(api): handle Fastify parse errors, cache-control on errors, and prod seed guard`, `fix(shared): bound integer DTO fields against pg int overflow`, `docs: clean up AI_LOG.md`).
4. Report:
   - Files changed and commit hashes.
   - Exact command outputs for `pnpm typecheck`, `REQUIRE_DB=true pnpm test`, and `pnpm format:check`.
   - Any deviations or remaining risks before Step 4.

After you finish, validate the plan with [test-audit](slashCommand;test-audit) and address any proposed fixes and missing test cases.
````

### Prompt 2
`/goal`
Address proposed fixes and add missing test cases

After each fix and a new test case run `/test-audit`  to make sure no new issue comes up.
