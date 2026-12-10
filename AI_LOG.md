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
