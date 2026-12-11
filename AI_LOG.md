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

### Prompt 13
3 steps from the plan are impelemented
adversarial-review Review the current implementation

### Prompt 14
`/compact` summaraize the chat. Leave only sammary, the task attached document, and the plan

### Prompt 15
Create a detailed prompt for the step 4

### Prompt 16
Create a detailed prompt for the step 5

### Prompt 17
5 steps from the plan are impelemented
`/adversarial-review` Review the current implementation

### Prompt 18
Create a prompt to adress the listed issues

### Prompt 19
5 steps from the plan are impelemented
`/adversarial-review` Review the current implementation

### Prompt 20
`/compact` summaraize the chat. Leave only sammary, the task attached document, and the plan

### Prompt 21
Create a detailed prompt for the step 6

### Prompt 22
Create a detailed prompt for the step 7

### Prompt 23
7 steps from the plan are impelemented
`/adversarial-review` Review the current implementation

### Prompt 25
`/compact` summaraize the chat. Leave only sammary, the task attached document, and the plan

### Prompt 26
7 steps from the plan are impelemented
`/adversarial-review` Review the current implementation

### Prompt 27
Create a detailed prompt for the step 8

### Prompt 28
8 steps from the plan are impelemented
`/adversarial-review` Review the current implementation

### Prompt 29
Create a prompt to adress the listed issues

### Prompt 30
8 steps from the plan are impelemented
`/adversarial-review` Review the current implementation

### Prompt 31
`/compact` summaraize this conversation. Leave only summary, the task attached document, and the plan

### Prompt 32
Create a detailed prompt for the step 9

### Prompt 33
Based on the attached task file, list all validation checkpoints required to verify the final outcome.
- clean-machine setup
- 4 proof tests via verify skill
- security boundaries
- E2E, UI, back office flows
- deliverables/docs matching the code (for Gemini and for Claude with focus on Claude as it will be reviewed by Claude)
- Doublecheck: "A unit can never be sold twice, and stock never goes below zero"

Prepare a checklist with acceptance criteria.

### Prompt 34
continue

### Prompt 35
`/verify-dropvault`

### Prompt 36
`/verify-dropvault`

### Prompt 37
`/compact` summaraize this conversation. Leave only summary, the task attached document, and the plan

### Prompt 38
Validate the final repo state.
Use next skills:
`/adversarial-review` 
`/test-audit` 
`/verify-dropvault` 

If you see any functional or technical blocker provide instructions to address it in the outcome prompt.
If any not critical issue can be fixed easily add instructions to the outcome prompt.
If you see non-blocking issues or risks that might be dangerous to fix easily. If they can be adressed without broken changes or require huge code changes or re-design - list them in the outcome table with priority and criticality rate.
Actualize the `DECISIONS.md` file with last findings to highlight last risks and decisions from the outcome table. Items that won't be addressed in this session.

The outcome should include:
- a promt with obvious instructions to address simple or blocking issues.
- a table with listed risks and issues that don't block the task from reviewing.

### Prompt 39
Revalidate the final repo state. This is the second round of this request. The main idea is to make sure that blockers and easy fixes in the prompt are addressed and there are no new risks or issues.

The previous request:
----
Use next skills:
`/adversarial-review` 
`/test-audit` 
`/verify-dropvault` 

If you see any functional or technical blocker provide instructions to address it in the outcome prompt.
If any not critical issue can be fixed easily add instructions to the outcome prompt.
If you see non-blocking issues or risks that might be dangerous to fix easily. If they can be adressed without broken changes or require huge code changes or re-design - list them in the outcome table with priority and criticality rate.
Actualize the `DECISIONS.md` file with last findings to highlight last risks and decisions from the outcome table. Items that won't be addressed in this session.

The outcome should include:
- a promt with obvious instructions to address simple or blocking issues.
- a table with listed risks and issues that don't block the task from reviewing.
----

### Prompt 40
Append to the `DECISIONS.md` file with recommendations from the prompt that you've provided.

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

## Conversation: DropVault Pre-Step 4 Hardening Prompt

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


## Conversation: DropVault Step 4 Inventory, Payments, Webhooks, Refunds, Gifts And Test Controls

### Prompt 1
````
/goal 
# Prompt — DropVault Step 4: Inventory Core, Checkout, Sweeper, Webhooks, Refunds, Gifts & Test Controls

> Copy everything below the line into the coding agent as one prompt. It is self-contained: the agent does not need the planning conversation.

---

You are implementing **step 4 (inventory core, payments/webhooks, auto-refunds, gifts, admin orders/reconcile, and test controls)** of **DropVault** in `/Users/admin/Projects/DropVault`. Steps 1–3 (workspace skeleton, Docker stack, `0001_init.sql`, scrypt/seed, `ControllableClock`, auth/sessions/RBAC, catalog, and admin drop creation) are already committed on `main` (`69025fc`). Read `AGENTS.md` first and follow every rule in it.

Your job in this step is:
1. Shared DTOs, error codes, and browser-safe signing payload builders in `packages/shared/src/index.ts`.
2. Config additions (`PAYMENTS_PUBLIC_URL`, `PAYMENTS_INTERNAL_URL`) + small Step 3 review cleanups (`errors.ts` 404 mapping, `bootstrapApp` error cleanup, `x-api-key` pino redaction).
3. Inventory reservation (`POST /api/offers/:id/reserve`) — pooled, numbered (specific serials all-or-nothing or "any available"), single-statement per-player limit charged to recipient, gift recipient lookup, required `Idempotency-Key` header.
4. Idempotent checkout (`POST /api/orders/:id/checkout`) — returns signed pay URL to `payments-mock` with zero outbound HTTP while holding a DB connection.
5. Shared `releaseOrder()` transition + 1 s single-flight in-process sweeper + deterministic `sweepNow()`.
6. Pure `nextPaymentState` state machine + `POST /api/webhooks/payments` (HMAC-SHA256 over raw body, wall-clock skew ≤ 5 min, append-only `webhook_events`, `FOR UPDATE` on `payments`, order confirmation + `receipt_id` + `gift_claims` + post-commit `gift.link_issued` log line, late payment → `refund_pending`).
7. Background auto-refund worker (runs after commit with zero DB connection held during outbound HTTP to `POST /refunds`).
8. Viewer-shaped player endpoints: `GET /api/orders` (My purchases: buyer OR confirmed recipient), `GET /api/orders/:id`, `GET /api/receipts/:id`, `POST /api/gifts/claim` (atomic single-statement claim; wrong user gets `404` without consuming token).
9. Shared `computeOfferInvariants()` reconciliation helper + updated `GET /api/admin/offers/:id/stock` (adds `reconcile`) + `GET /api/admin/orders` (with payment status and full webhook history).
10. Test-only `/__test/*` routes (mounted only when `TEST_CONTROLS=true`, protected by `X-Test-Token` via `timingSafeEqual`).
11. Unit tests (`nextPaymentState`, `signing`, `sweeper` + `sweepNow` with fake clock, `refundWorker` with mock provider) and DB integration tests covering every invariant, concurrency race, late payment, wrong-user gift claim, authorization boundary, and test control.

No `apps/payments-mock` route implementation (Step 5), no proof tests or verify skills (Step 6), and no `apps/web` UI changes (Steps 7–8) in this step.

---

## 0. Non-negotiable invariants & ground rules

- **Minimal, scoped diff.** Touch only files required for Step 4. Do not touch `apps/payments-mock` or `apps/web`.
- **Single conditional `UPDATE`/upsert per state change**, guarded by the expected from-state, in a short `READ COMMITTED` transaction. Never do read-then-write in application code for stock, limits, orders, payments, or gift claims.
- **Global lock order on EVERY code path:** `payment → order → usage → units → offer`. Numbered serials are ALWAYS locked in ascending `serial` order (`ORDER BY serial ASC`).
- **No external I/O (HTTP, provider calls, gift-link logging) while holding a pooled DB connection or inside a transaction.** All side effects (outbound `/refunds` HTTP, `gift.link_issued` log line) run strictly after commit.
- **Time comes only from `Clock`, read ONCE per unit of work** (once per request, sweeper tick, `sweepNow` fresh run, or webhook) and passed into SQL as a parameter. Never use SQL `now()` or `Date.now()` in domain code. **Exception:** webhook HMAC timestamp skew (`<= 300s`) MUST use real wall-clock `Date.now()`, never `clock.now()`.
- **Authorization enforced on the server:** unauthorized player resources (`orders`, `receipts`, `checkout`, wrong-user `gifts/claim`) return `404`, NEVER `403`. `/api/admin/*` enforces `requireRole(UserRole.ADMIN)` (`401`/`403`).
- **No secret leakage:** never log `WEBHOOK_SECRET`, `PROVIDER_API_KEY`, `TEST_CONTROL_TOKEN`, session cookies, or `x-api-key`. (`gift.link_issued` intentionally logs `claimUrl` post-commit per the approved design.)
- **Verify before claiming.** Run every command in §11 and report actual output.
- **Stop when stuck.** If the same failure occurs twice or a requirement conflicts with existing code, stop and report.
- **Real commit history.** Make small conventional commits as listed in §12. Do not squash, do not push.

---

## 1. Shared schemas, error codes & signing payload builders (`packages/shared/src/index.ts`)

Keep `@dropvault/shared` 100% browser-safe (no `node:*` imports). Keep all existing exports intact and add:

### 1.1 Expanded `ErrorCode` & `ErrorBody`
Add to `ErrorCode` (and `ErrorBody.shape.code`):
- `SOLD_OUT: 'SOLD_OUT'`
- `NOT_LIVE: 'NOT_LIVE'`
- `SERIAL_TAKEN: 'SERIAL_TAKEN'`
- `LIMIT_EXCEEDED: 'LIMIT_EXCEEDED'`
- `EXPIRED: 'EXPIRED'`
- `ALREADY_CLAIMED: 'ALREADY_CLAIMED'`
- `GIFT_LINK_INVALID: 'GIFT_LINK_INVALID'`
- `CONFLICT: 'CONFLICT'`

### 1.2 Webhook & Gift enums
- `WebhookEventType`: `{ PAYMENT_SUCCEEDED: 'payment.succeeded', PAYMENT_FAILED: 'payment.failed' }` (`WebhookEventTypeSchema`) — matches `apps/api/src/db/seed.ts`.
- `WebhookEventResult`: `{ APPLIED: 'applied', DUPLICATE: 'duplicate', IGNORED_STALE: 'ignored_stale', LATE_REFUND: 'late_refund', UNKNOWN_PAYMENT: 'unknown_payment' }` (`WebhookEventResultSchema`) — matches `0001_init.sql` CHECK constraint.
- `GiftClaimStatus`: `{ SENT: 'sent', OPENED: 'opened', LINK_EXPIRED: 'link_expired' }` (`GiftClaimStatusSchema`).
- `OrderViewerRole`: `{ SELF: 'self', BUYER: 'buyer', RECIPIENT: 'recipient' }` (`OrderViewerRoleSchema`).

### 1.3 Reserve & Checkout DTOs
- `ReserveOfferRequest`:
  ```ts
  export const ReserveOfferRequest = z
    .object({
      quantity: z.number().int().positive().max(100).optional(),
      serials: z.array(z.number().int().positive().max(10_000)).min(1).max(100).optional(),
      recipientUsername: z.string().trim().min(1).max(64).optional(),
      recipientId: z.string().uuid().optional(),
    })
    .superRefine((val, ctx) => {
      if (val.quantity === undefined && val.serials === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['quantity'],
          message: 'Either quantity or serials is required',
        });
      }
      if (val.quantity !== undefined && val.serials !== undefined && val.serials.length !== val.quantity) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['quantity'],
          message: 'quantity must match serials length when both are provided',
        });
      }
      if (val.serials !== undefined && new Set(val.serials).size !== val.serials.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['serials'],
          message: 'serials must not contain duplicates',
        });
      }
      if (val.recipientId !== undefined && val.recipientUsername !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['recipientUsername'],
          message: 'Provide either recipientId or recipientUsername, not both',
        });
      }
    });
  ```
- `ReserveOrderResponse`:
  ```ts
  {
    orderId: z.string().uuid(),
    offerId: z.string().uuid(),
    buyerId: z.string().uuid(),
    recipientId: z.string().uuid(),
    isGift: z.boolean(),
    quantity: z.number().int().positive(),
    serials: z.array(z.number().int().positive()).nullable(),
    amountCents: z.number().int().positive(),
    status: OrderStatusSchema,
    createdAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    serverTime: z.string().datetime(),
  }
  ```
- `CheckoutResponse`:
  ```ts
  {
    paymentId: z.string().uuid(),
    orderId: z.string().uuid(),
    amountCents: z.number().int().positive(),
    status: PayStatusSchema,
    payUrl: z.string().url(),
    expiresAt: z.string().datetime(),
    serverTime: z.string().datetime(),
  }
  ```

### 1.4 Orders, Receipts & Gift Claim DTOs
- `CounterpartyDto`: `{ username: z.string(), displayName: z.string() }`
- `MyOrderDto`:
  ```ts
  {
    id: z.string().uuid(),
    offerId: z.string().uuid(),
    offerTitle: z.string(),
    gameSlug: z.string(),
    gameName: z.string(),
    stockType: StockTypeSchema,
    quantity: z.number().int().positive(),
    serials: z.array(z.number().int().positive()).nullable(),
    amountCents: z.number().int().positive(),
    status: OrderStatusSchema,
    paymentStatus: PayStatusSchema.nullable(),
    refundedLate: z.boolean(),
    isGift: z.boolean(),
    viewerRole: OrderViewerRoleSchema,
    counterparty: CounterpartyDto.nullable(),
    receiptId: z.string().nullable(),
    giftClaimStatus: GiftClaimStatusSchema.nullable(),
    giftClaimedAt: z.string().datetime().nullable(),
    giftClaimExpiresAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    confirmedAt: z.string().datetime().nullable(),
  }
  ```
- `MyOrdersResponse`: `{ items: z.array(MyOrderDto), serverTime: z.string().datetime() }`
- `OrderDetailResponse`: `{ order: MyOrderDto, serverTime: z.string().datetime() }`
- `ReceiptDto`:
  ```ts
  {
    receiptId: z.string(),
    qrPayload: z.string(),
    orderId: z.string().uuid(),
    offerId: z.string().uuid(),
    offerTitle: z.string(),
    gameName: z.string(),
    stockType: StockTypeSchema,
    quantity: z.number().int().positive(),
    serials: z.array(z.number().int().positive()).nullable(),
    amountCents: z.number().int().positive(),
    confirmedAt: z.string().datetime(),
    recipient: z.object({ id: z.string().uuid(), username: z.string(), displayName: z.string() }),
    isGift: z.boolean(),
    giftedBy: CounterpartyDto.nullable(),
  }
  ```
- `ClaimGiftRequest`: `{ token: z.string().trim().min(1).max(256) }`
- `ClaimGiftResponse`: `{ orderId: z.string().uuid(), receiptId: z.string(), claimedAt: z.string().datetime(), receipt: ReceiptDto }`

### 1.5 Webhook & Refund DTOs
- `PaymentWebhookPayload`:
  ```ts
  {
    eventId: z.string().min(1).max(128),
    type: WebhookEventTypeSchema,
    paymentId: z.string().uuid(),
    amountCents: z.number().int().positive().max(PG_INT4_MAX),
  }
  ```
- `WebhookAckResponse`: `{ received: z.literal(true), result: WebhookEventResultSchema }`
- `ProviderRefundRequest`: `{ paymentId: z.string().uuid(), amountCents: z.number().int().positive() }`
- `ProviderRefundResponse`: `{ refundRef: z.string().min(1), status: z.literal('refunded') }`

### 1.6 Reconciliation, Admin Orders & Test Control DTOs
- `OfferReconcileDto`: `{ ok: z.boolean(), diffs: z.array(z.string()) }`
- Extend `OfferStockResponse` by adding `reconcile: OfferReconcileDto`.
- `OfferInvariantsResponse`:
  ```ts
  {
    ok: z.boolean(),
    offerId: z.string().uuid(),
    stockType: StockTypeSchema,
    counters: z.object({ total: z.number().int(), available: z.number().int(), reserved: z.number().int(), sold: z.number().int() }),
    recomputed: z.object({
      ordersReserved: z.number().int(),
      ordersConfirmed: z.number().int(),
      usageHeld: z.number().int(),
      usagePurchased: z.number().int(),
      limitViolations: z.number().int(),
      unitsTotal: z.number().int().nullable(),
      unitsAvailable: z.number().int().nullable(),
      unitsReserved: z.number().int().nullable(),
      unitsSold: z.number().int().nullable(),
      mismatchedUnitOrders: z.number().int().nullable(),
    }),
    diffs: z.array(z.string()),
  }
  ```
- `AdminOrdersQuery`:
  - `offerId`: optional UUID (empty string → `undefined`)
  - `status`: optional `OrderStatusSchema` (empty string → `undefined`)
  - `paymentStatus`: optional `PayStatusSchema` (empty string → `undefined`)
  - `page`: coerced int `1..100_000`, default `1`
  - `pageSize`: coerced int `1..100`, default `25`
- `AdminWebhookEventDto`: `{ id: z.string(), providerEventId: z.string(), eventType: z.string(), receivedAt: z.string().datetime(), result: WebhookEventResultSchema }`
- `AdminOrderDto`:
  ```ts
  {
    id: z.string().uuid(),
    offerId: z.string().uuid(),
    offerTitle: z.string(),
    buyer: z.object({ id: z.string().uuid(), username: z.string(), displayName: z.string() }),
    recipient: z.object({ id: z.string().uuid(), username: z.string(), displayName: z.string() }),
    isGift: z.boolean(),
    quantity: z.number().int().positive(),
    serials: z.array(z.number().int().positive()).nullable(),
    amountCents: z.number().int().positive(),
    status: OrderStatusSchema,
    createdAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    confirmedAt: z.string().datetime().nullable(),
    receiptId: z.string().nullable(),
    refundedLate: z.boolean(),
    payment: z
      .object({
        id: z.string().uuid(),
        status: PayStatusSchema,
        amountCents: z.number().int().positive(),
        refundRef: z.string().nullable(),
        createdAt: z.string().datetime(),
        updatedAt: z.string().datetime(),
      })
      .nullable(),
    webhookEvents: z.array(AdminWebhookEventDto),
  }
  ```
- `AdminOrdersResponse`: `{ items: z.array(AdminOrderDto), total: z.number().int().nonnegative(), page: z.number().int().positive(), pageSize: z.number().int().positive(), serverTime: z.string().datetime() }`
- Test Control DTOs:
  - `TestClockResponse`: `{ serverTime: z.string().datetime(), nowMs: z.number().int(), offsetMs: z.number().int().nonnegative() }`
  - `TestClockAdvanceRequest`: `{ ms: z.number().int().positive().max(365 * 24 * 3_600_000) }`
  - `TestClockAdvanceResponse`: `TestClockResponse.extend({ expiredCount: z.number().int().nonnegative() })`
  - `TestCreatePlayersRequest`: `{ count: z.number().int().min(1).max(1000), prefix: z.string().trim().min(1).max(32).optional() }`
  - `TestCreatedPlayerDto`: `{ id: z.string().uuid(), username: z.string(), displayName: z.string(), cookie: z.string() }`
  - `TestCreatePlayersResponse`: `{ players: z.array(TestCreatedPlayerDto) }`

### 1.7 Pure canonical signing string helpers (browser-safe, shared with Step 5 `payments-mock`)
Export two pure string-formatting functions so API and `payments-mock` never drift:
- `buildCheckoutPayUrlCanonical(params: { paymentId: string; orderId: string; amountCents: number; expiresAt: string; returnUrl: string }): string`
  → `${params.paymentId}|${params.orderId}|${params.amountCents}|${params.expiresAt}|${params.returnUrl}`
- `buildWebhookSignaturePayload(timestampSec: number, rawBody: string): string`
  → `${timestampSec}.${rawBody}`

---

## 2. Config, error handler & boot cleanup

### 2.1 `apps/api/src/config.ts`, `.env.example`, `compose.yaml`
- Add to `EnvSchema` in `apps/api/src/config.ts`:
  - `PAYMENTS_PUBLIC_URL: z.string().url().default('http://localhost:4000')` (or required URL with `.env.example` + `compose.yaml` + all test fixtures updated — prefer **required `z.string().url()`** per AGENTS.md "Never hard-code URLs", and add it to `.env.example`, `compose.yaml`, and all 8 `apps/api/test/` config fixtures: `config.test.ts`, `health.test.ts`, `errors.test.ts`, `main.test.ts`, `pool.int.test.ts`, `auth.int.test.ts`, `catalog.int.test.ts`, `admin-offers.int.test.ts`!).
  - `PAYMENTS_INTERNAL_URL: z.string().url()` (required — same parity across `.env.example`, `compose.yaml`, and the 8 test files).
- `.env.example`:
  ```env
  # Public URL of payments-mock for browser checkout redirects
  PAYMENTS_PUBLIC_URL=http://localhost:4000
  # Internal URL of payments-mock for server-to-server refund calls
  PAYMENTS_INTERNAL_URL=http://localhost:4000
  ```
- `compose.yaml` under `api.environment`:
  ```yaml
  PAYMENTS_PUBLIC_URL: ${PAYMENTS_PUBLIC_URL:-http://localhost:4000}
  PAYMENTS_INTERNAL_URL: http://payments-mock:4000
  ```
- Note: if a developer already has an existing local `.env` without those two keys, remind yourself in verification to re-run `./scripts/bootstrap.sh --force` or append them to `.env` before running `pnpm test` / `docker compose up`.

### 2.2 Minor Step 3 review cleanups
- `apps/api/src/http/errors.ts`: in the `statusCode >= 400 && statusCode < 500` branch, map `statusCode === 404` to `ErrorCode.NOT_FOUND` (keep all other 4xx Fastify parse/media-type errors as `ErrorCode.VALIDATION_FAILED`).
- `apps/api/src/http/server.ts`: add `'req.headers["x-api-key"]'` to pino `redact`.
- `apps/api/src/auth/middleware.ts`: also skip session lookup for `pathname === '/api/webhooks/payments'` (webhooks authenticate via HMAC, not session cookies).
- `apps/api/src/main.ts`:
  - In `bootstrapApp()`: wrap `runMigrationsFn` / `seedDatabaseFn` in `try { ... } catch (err) { await app.close().catch(() => {}); await pool.end().catch(() => {}); throw err; }` so failed boots do not leak resources.
  - Start background workers (`sweeper.start()` and `refundWorker.start()`) ONLY in `main()` after `bootstrapApp()` succeeds (never auto-start intervals inside `buildServer()` by default, so unit/inject tests with `dummyPool` never spawn background timers; `buildServer()` registers `app.addHook('onClose', async () => { await sweeper.stop(); await refundWorker.stop(); })` so `app.close()` cleanly drains and stops them if started).

---

## 3. Signing & Payment State Machine (`apps/api/src/payments/`)

### 3.1 `apps/api/src/payments/signing.ts`
- `signCheckoutPayUrl(config: Pick<AppConfig, 'PAYMENTS_PUBLIC_URL' | 'PUBLIC_APP_URL' | 'WEBHOOK_SECRET'>, params: { paymentId: string; orderId: string; amountCents: number; expiresAt: Date; requestId: string }): string`:
  - `returnUrl = `${config.PUBLIC_APP_URL.replace(/\/$/, '')}/orders/${params.orderId}``
  - `expiresAtIso = params.expiresAt.toISOString()`
  - `canonical = buildCheckoutPayUrlCanonical({ paymentId: params.paymentId, orderId: params.orderId, amountCents: params.amountCents, expiresAt: expiresAtIso, returnUrl })`
  - `sig = createHmac('sha256', config.WEBHOOK_SECRET).update(canonical, 'utf8').digest('hex')`
  - Construct URL `${config.PAYMENTS_PUBLIC_URL.replace(/\/$/, '')}/pay` with query params `paymentId`, `orderId`, `amountCents`, `expiresAt`, `returnUrl`, `requestId`, `sig`.
- `signWebhookHeader(secret: string, rawBody: string | Buffer, timestampSec: number): string`:
  - Computes `v1 = createHmac('sha256', secret).update(`${timestampSec}.`).update(rawBody).digest('hex')`.
  - Returns `t=${timestampSec},v1=${v1}`. (Useful in tests too!)
- `verifyWebhookSignature(options: { header: string | undefined; rawBody: Buffer; secret: string; nowWallMs?: number; maxSkewSec?: number }): { ok: true; timestampSec: number } | { ok: false; reason: string }`:
  - Strictly parse `t=<digits>,v1=<64-hex-chars>` (allowing optional whitespace around comma only, rejecting missing/extra parts or non-integer `t` or invalid hex).
  - Default `nowWallMs = Date.now()` (**real wall-clock time**, NEVER `Clock`), `maxSkewSec = 300`.
  - Reject if `Math.abs(Math.floor(nowWallMs / 1000) - timestampSec) > maxSkewSec`.
  - Compute expected HMAC digest `Buffer` (32 bytes) over `${timestampSec}.` + `rawBody`.
  - Decode `v1` to `Buffer` (32 bytes) and verify `expected.length === provided.length && timingSafeEqual(expected, provided)`.

### 3.2 `apps/api/src/payments/state-machine.ts` (pure, zero I/O)
Export:
```ts
export type PaymentTransitionAction = 'confirm_order' | 'fail_and_release_order' | 'mark_refund_pending' | 'none';

export interface PaymentTransitionDecision {
  nextStatus: PayStatus;
  action: PaymentTransitionAction;
  webhookResult: WebhookEventResult;
}

export function nextPaymentState(input: {
  currentStatus: PayStatus;
  eventType: WebhookEventType;
  orderConfirmable: boolean;
  isExactDuplicate: boolean;
}): PaymentTransitionDecision
```
Exact truth table:
1. If `isExactDuplicate === true`: `{ nextStatus: currentStatus, action: 'none', webhookResult: 'duplicate' }`.
2. `currentStatus === 'pending'`:
   - `payment.succeeded` & `orderConfirmable === true` → `{ nextStatus: 'succeeded', action: 'confirm_order', webhookResult: 'applied' }`
   - `payment.succeeded` & `orderConfirmable === false` → `{ nextStatus: 'refund_pending', action: 'mark_refund_pending', webhookResult: 'late_refund' }`
   - `payment.failed` → `{ nextStatus: 'failed', action: 'fail_and_release_order', webhookResult: 'applied' }`
3. `currentStatus === 'failed'`:
   - `payment.succeeded` → `{ nextStatus: 'refund_pending', action: 'mark_refund_pending', webhookResult: 'late_refund' }` (captured money dominates)
   - `payment.failed` → `{ nextStatus: 'failed', action: 'none', webhookResult: 'duplicate' }`
4. `currentStatus === 'succeeded' | 'refund_pending' | 'refunded'`:
   - `payment.succeeded` → `{ nextStatus: currentStatus, action: 'none', webhookResult: 'duplicate' }`
   - `payment.failed` → `{ nextStatus: currentStatus, action: 'none', webhookResult: 'ignored_stale' }`

---

## 4. Inventory Core: Reserve, Release, Checkout (`apps/api/src/services/inventory.ts`)

### 4.1 `releaseOrder(client, orderId, targetStatus, now)`
Shared by the sweeper (`targetStatus = 'expired'`), `sweepNow()`, webhook `payment.failed` (`targetStatus = 'payment_failed'`), and late-webhook expiry cleanup (`targetStatus = 'expired'`).
Runs inside caller's `READ COMMITTED` transaction, preserving lock order `order → usage → units → offer`:
1. Conditional `UPDATE orders`:
   ```sql
   UPDATE orders
   SET status = $2::order_status
   WHERE id = $1
     AND status = 'reserved'
     AND ($2::order_status <> 'expired' OR expires_at <= $3)
   RETURNING id, offer_id, recipient_id, quantity, serials
   ```
   - If `0` rows returned → return `{ released: false }` (idempotent no-op).
2. `UPDATE player_offer_usage SET held = held - $3 WHERE offer_id = $1 AND player_id = $2 AND held >= $3` (assert `rowCount === 1`, else throw an invariant error so tx rolls back).
3. If `row.serials !== null`:
   ```sql
   WITH target_units AS (
     SELECT offer_id, serial
     FROM units
     WHERE order_id = $1 AND status = 'reserved'
     ORDER BY serial ASC
     FOR UPDATE
   )
   UPDATE units u
   SET status = 'available', order_id = NULL
   FROM target_units t
   WHERE u.offer_id = t.offer_id AND u.serial = t.serial
   ```
   Assert `rowCount === row.quantity`.
4. `UPDATE offers SET reserved_count = reserved_count - $2, available_count = available_count + $2 WHERE id = $1 AND reserved_count >= $2` (assert `rowCount === 1`).
5. Return `{ released: true, orderId: row.id, offerId: row.offer_id, from: 'reserved', to: targetStatus }`.

### 4.2 `POST /api/offers/:id/reserve` (`preHandler: requireAuth`)
- Validate `:id` (UUID), body (`ReserveOfferRequest`), and **required** `Idempotency-Key` header (`z.string().uuid()` — missing or non-UUID → `400 VALIDATION_FAILED`).
- Read `const now = clock.now()` **once**.
- Pre-tx read (no locks):
  - Fetch offer metadata `SELECT id, stock_type, price_cents, total_stock, per_player_limit, opens_at, ends_at FROM offers WHERE id = $1`. If missing → `404 NOT_FOUND`.
  - Validate request against `offer.stock_type`:
    - If `pooled` and `body.serials !== undefined` → `400 VALIDATION_FAILED` (`'Serial selection is only supported for numbered offers'`).
    - If `numbered` and `body.serials !== undefined`: check every serial `<= offer.total_stock` (else `400 VALIDATION_FAILED` `'Requested serial exceeds offer total stock'`).
    - Compute `quantity = body.serials ? body.serials.length : body.quantity!`.
    - Compute `amountCents = offer.price_cents * quantity` (guard `<= 2_147_483_647`, else `400 VALIDATION_FAILED`).
  - Resolve `recipientId`:
    - Default `req.user!.id`.
    - If `body.recipientId` or `body.recipientUsername` provided: query `SELECT id FROM users WHERE id = $1` or `WHERE username = $1`; if not found → `400 VALIDATION_FAILED` (`'Recipient not found'`).
- Inside `withTransaction(pool, ...)`:
  - **Step 1 (lock `order` + idempotency):**
    ```sql
    INSERT INTO orders (
      id, offer_id, buyer_id, recipient_id, quantity, serials,
      amount_cents, status, expires_at, created_at, idempotency_key
    )
    VALUES ($1, $2, $3, $4, $5, NULL, $6, 'reserved', $7, $8, $9)
    ON CONFLICT (buyer_id, idempotency_key) DO NOTHING
    RETURNING id, offer_id, buyer_id, recipient_id, quantity, serials, amount_cents, status, created_at, expires_at
    ```
    where `expiresAt = new Date(now.getTime() + config.RESERVATION_TTL_SECONDS * 1000)`.
    - If `0` rows returned (an earlier tx with `(buyer_id, idempotency_key)` committed):
      - Fetch `SELECT id, offer_id, buyer_id, recipient_id, quantity, serials, amount_cents, status, created_at, expires_at FROM orders WHERE buyer_id = $1 AND idempotency_key = $2`.
      - If `!existing`: throw `500 INTERNAL` (impossible unless deleted).
      - Verify `existing.offer_id === offerId && existing.recipient_id === recipientId && existing.quantity === quantity` (and if `body.serials` was passed, check sorted equality with `existing.serials`); if mismatched → throw `409 CONFLICT` (`'Idempotency-Key already used with different reservation parameters'`).
      - Return `{ statusCode: 200, order: existing }`!
  - **Step 2 (window check after idempotency):**
    - If `now < offer.opens_at || now >= offer.ends_at` → throw `409 NOT_LIVE` (`'Drop is not currently live'`).
  - **Step 3 (lock `usage` — single-statement upsert charged to `recipientId`):**
    ```sql
    INSERT INTO player_offer_usage (offer_id, player_id, held, purchased)
    SELECT $1, $2, $3, 0
    FROM offers
    WHERE id = $1 AND $3 <= per_player_limit
    ON CONFLICT (offer_id, player_id) DO UPDATE
      SET held = player_offer_usage.held + EXCLUDED.held
      WHERE player_offer_usage.held + player_offer_usage.purchased + EXCLUDED.held
            <= (SELECT per_player_limit FROM offers WHERE id = $1)
    RETURNING held, purchased
    ```
    - If `0` rows returned → throw `409 LIMIT_EXCEEDED` (`'Per-player purchase limit exceeded'`).
  - **Step 4 (lock `units` if `stock_type === 'numbered'`, ascending serial order):**
    - Specific serials (`body.serials`):
      - Sort ascending: `const sorted = [...body.serials].sort((a, b) => a - b)`.
      - Lock in ascending order:
        ```sql
        SELECT serial
        FROM units
        WHERE offer_id = $1 AND serial = ANY($2::int[]) AND status = 'available'
        ORDER BY serial ASC
        FOR UPDATE
        ```
      - If `locked.rows.length !== sorted.length` → throw `409 SERIAL_TAKEN` (`'One or more requested serials are no longer available'`).
      - Update: `UPDATE units SET status = 'reserved', order_id = $3 WHERE offer_id = $1 AND serial = ANY($2::int[]) AND status = 'available'` (assert `rowCount === sorted.length`).
      - `allocatedSerials = sorted`.
    - "Any available" (`body.serials === undefined`):
      ```sql
      SELECT serial
      FROM units
      WHERE offer_id = $1 AND status = 'available'
      ORDER BY serial ASC
      LIMIT $2
      FOR UPDATE SKIP LOCKED
      ```
      - If `locked.rows.length < quantity` → throw `409 SOLD_OUT` (`'Not enough available units'`).
      - `allocatedSerials = locked.rows.map((r) => r.serial)`.
      - Update: `UPDATE units SET status = 'reserved', order_id = $3 WHERE offer_id = $1 AND serial = ANY($2::int[]) AND status = 'available'` (assert `rowCount === quantity`).
    - Snapshot `allocatedSerials` onto our newly inserted `orders` row: `UPDATE orders SET serials = $2 WHERE id = $1` (safe: our tx already inserted and exclusively holds this uncommitted row, so lock order `order → usage → units → offer` is preserved).
  - **Step 5 (lock `offer` — atomic conditional counter update):**
    ```sql
    UPDATE offers
    SET available_count = available_count - $2,
        reserved_count = reserved_count + $2
    WHERE id = $1
      AND available_count >= $2
      AND opens_at <= $3
      AND $3 < ends_at
    RETURNING available_count, reserved_count, sold_count
    ```
    - If `0` rows returned:
      - If `now < offer.opens_at || now >= offer.ends_at` → throw `409 NOT_LIVE`, else throw `409 SOLD_OUT` (`'Offer is sold out'`).
- After commit:
  - On `201`: log `{ event: 'order.reserved', orderId, offerId, from: null, to: 'reserved', quantity, serials: allocatedSerials }`.
  - Return `201` (new) or `200` (idempotent replay) `ReserveOrderResponse`.

### 4.3 `POST /api/orders/:id/checkout` (`preHandler: requireAuth`)
- Validate `:id` (UUID). Read `const now = clock.now()` **once**.
- **ZERO outbound HTTP calls.**
- Inside `withTransaction(pool, ...)`:
  1. Un-locked ownership pre-check: `SELECT id, buyer_id, amount_cents, status, expires_at FROM orders WHERE id = $1`. If missing or `order.buyer_id !== req.user!.id` → throw `404 NOT_FOUND`.
  2. Respect global lock order `payment → order`:
     - Try locking existing payment first: `SELECT id, status, amount_cents FROM payments WHERE order_id = $1 FOR UPDATE`.
     - If a payment row exists:
       - Lock order: `SELECT status, expires_at FROM orders WHERE id = $1 FOR UPDATE`.
       - If `order.status === 'expired' || (order.status === 'reserved' && order.expires_at <= now)` → throw `409 EXPIRED` (`'Reservation has expired'`).
       - If `order.status !== 'reserved' || payment.status !== 'pending'` → throw `409 CONFLICT` (`'Order cannot be checked out in its current state'`).
       - Return `{ created: false, payment, expiresAt: order.expires_at }`.
     - If no payment row existed yet:
       - Lock order: `SELECT id, buyer_id, amount_cents, status, expires_at FROM orders WHERE id = $1 FOR UPDATE`.
       - If `order.status === 'expired' || (order.status === 'reserved' && order.expires_at <= now)` → throw `409 EXPIRED` (`'Reservation has expired'`).
       - If `order.status !== 'reserved'` → throw `409 CONFLICT` (`'Order cannot be checked out in its current state'`).
       - Idempotent insert:
         ```sql
         INSERT INTO payments (id, order_id, amount_cents, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'pending', $4, $4)
         ON CONFLICT (order_id) DO NOTHING
         RETURNING id, status, amount_cents
         ```
       - If `1` row returned → `{ created: true, payment: inserted, expiresAt: order.expires_at }`.
       - If `0` rows returned (concurrent checkout beat us): read existing payment `SELECT id, status, amount_cents FROM payments WHERE order_id = $1`; if `payment.status !== 'pending'` → throw `409 CONFLICT`; return `{ created: false, payment, expiresAt: order.expires_at }`.
- After commit:
  - Build `payUrl = signCheckoutPayUrl(config, { paymentId, orderId, amountCents, expiresAt, requestId: req.id })`.
  - If `created`, log `{ event: 'payment.created', paymentId, orderId, from: null, to: 'pending', amountCents }`.
  - Return `201` (if `created`) or `200` (replay) `CheckoutResponse`.

---

## 5. Sweeper (`apps/api/src/jobs/sweeper.ts`) & Auto-Refund Worker (`apps/api/src/jobs/refunds.ts`)

### 5.1 `ReservationSweeper` (`apps/api/src/jobs/sweeper.ts`)
- Constructor accepts `{ pool, clock, logger, intervalMs = 1000, batchSize = 200 }`.
- Tracks `private timer: NodeJS.Timeout | null = null` and `private inFlight: Promise<SweepResult> | null = null`.
- `runSweep(mode: 'scheduled' | 'forced'): Promise<SweepResult>`:
  - Reads `const now = clock.now()` **once** at the start of the run.
  - Queries due candidate IDs (`SELECT id FROM orders WHERE status = 'reserved' AND expires_at <= $1 ORDER BY expires_at ASC LIMIT $2`).
  - For each `id`, runs a short `withTransaction(pool, ...)`:
    - If `mode === 'scheduled'`: locks with `SELECT id FROM orders WHERE id = $1 AND status = 'reserved' AND expires_at <= $2 FOR UPDATE SKIP LOCKED`.
    - If `mode === 'forced'`: locks with `SELECT id FROM orders WHERE id = $1 AND status = 'reserved' AND expires_at <= $2 FOR UPDATE` (**NO `SKIP LOCKED`**, so any briefly locked order is waited for, never skipped).
    - If row locked, calls `releaseOrder(client, id, 'expired', now)`.
    - After commit, if `released`, logs `{ event: 'order.expired', orderId, offerId, from: 'reserved', to: 'expired' }`.
  - In `mode === 'forced'`, loops until a batch returns fewer than `batchSize` candidates (or 0 candidates) so >200 due reservations are all expired synchronously.
- `tick()` (called by `setInterval`):
  - Single-flight: if `this.inFlight !== null`, return immediately without overlapping.
  - Sets `this.inFlight = this.runSweep('scheduled').finally(() => { this.inFlight = null; })`, catching & logging errors so the timer never crashes the process.
- **`sweepNow(): Promise<SweepResult>`** (critical for F11 / Test #4):
  - Must wait for ANY currently running `inFlight` sweep (scheduled or forced) to finish, and THEN start a brand-new `runSweep('forced')` that reads `clock.now()` **again** after the wait!
  - Serialize concurrent `sweepNow()` callers cleanly via a promise tail or loop:
    ```ts
    while (this.inFlight) {
      await this.inFlight.catch(() => {});
    }
    const freshRun = this.runSweep('forced');
    this.inFlight = freshRun;
    try {
      return await freshRun;
    } finally {
      if (this.inFlight === freshRun) {
        this.inFlight = null;
      }
    }
    ```
    (Make sure two simultaneous `sweepNow()` calls don't both exit the `while` loop on the same microtask before `this.inFlight` is assigned — because there is no `await` between exiting the `while` loop and `this.inFlight = freshRun`, JS single-threaded execution guarantees mutual exclusion across the `while` loop!)
- `start()` sets `this.timer = setInterval(() => void this.tick(), intervalMs)` and calls `this.timer.unref()`.
- `stop()` clears `this.timer` and awaits `this.inFlight` (if any).

### 5.2 `RefundWorker` (`apps/api/src/jobs/refunds.ts`)
- Define an injectable provider interface:
  ```ts
  export interface RefundProviderClient {
    refundPayment(params: {
      paymentId: string;
      amountCents: number;
      requestId: string;
    }): Promise<{ refundRef: string }>;
  }
  ```
- Implement `HttpRefundProviderClient` calling `POST ${config.PAYMENTS_INTERNAL_URL.replace(/\/$/, '')}/refunds` with headers `content-type: application/json`, `x-api-key: config.PROVIDER_API_KEY`, `idempotency-key: params.paymentId`, `x-request-id: params.requestId`, body `JSON.stringify({ paymentId, amountCents })`, `signal: AbortSignal.timeout(5000)`, parsing response with `ProviderRefundResponse`.
- `RefundWorker`:
  - Constructor accepts `{ pool, clock, provider, logger, intervalMs = 1000, batchSize = 50 }`.
  - `processPendingOnce(): Promise<{ processed: number; refunded: number; failed: number }>`:
    - **Step 1 (short DB read, released immediately):** `SELECT id, order_id, amount_cents FROM payments WHERE status = 'refund_pending' ORDER BY updated_at ASC LIMIT $1`.
    - **Step 2 (NO DB connection held):** For each row, call `provider.refundPayment({ paymentId: row.id, amountCents: row.amount_cents, requestId: randomUUID() })`. On failure, log `warn` and continue to next row (remains `refund_pending` for retry).
    - **Step 3 (short conditional `UPDATE` after HTTP succeeds):** Read `const now = clock.now()`, run:
      ```sql
      UPDATE payments
      SET status = 'refunded', refund_ref = $2, updated_at = $3
      WHERE id = $1 AND status = 'refund_pending'
      RETURNING id, order_id
      ```
      If updated, log `{ event: 'payment.refunded', paymentId: row.id, orderId: row.order_id, from: 'refund_pending', to: 'refunded', refundRef }`.
  - Single-flight `tick()`, `triggerSoon()` (schedules a non-blocking `setImmediate(() => void this.tick())` when enabled), `start()` (`setInterval` + `.unref()`), `stop()` (clear timer + await `inFlight`).

---

## 6. Payment Webhook Route (`apps/api/src/routes/webhooks.ts`)

Register `POST /api/webhooks/payments` inside an encapsulated Fastify plugin (`app.register(async (scoped) => { ... })`) with a scoped raw-body JSON content-type parser (`parseAs: 'buffer'`) so exact raw bytes are preserved for HMAC verification without affecting other routes.

Flow:
1. Extract `x-signature` header and verify with `verifyWebhookSignature({ header, rawBody, secret: config.WEBHOOK_SECRET })` (uses real wall-clock `Date.now()`).
   - If invalid → `req.log.warn({ event: 'webhook.signature_invalid', reason }, 'Rejected webhook with invalid signature')`, throw `new AppError(401, ErrorCode.UNAUTHORIZED, 'Invalid webhook signature')`. **Zero DB writes.**
2. Parse body with `PaymentWebhookPayload`. Read `const now = clock.now()` **once**.
3. Inside `withTransaction(pool, ...)`:
   - Lock payment first (global lock order `payment → order → usage → units → offer`):
     `SELECT id, order_id, amount_cents, status FROM payments WHERE id = $1 FOR UPDATE`.
   - If no payment row found:
     - Insert into `webhook_events (payment_id, provider_event_id, event_type, payload, received_at, result) VALUES (NULL, $1, $2, $3::jsonb, $4, 'unknown_payment')`.
     - Return `{ result: 'unknown_payment' }`.
   - Check amount match: if `payload.amountCents !== payment.amount_cents` → throw `new AppError(400, ErrorCode.VALIDATION_FAILED, 'Webhook amount mismatch')`.
   - Check exact redelivery under the payment lock:
     `SELECT 1 FROM webhook_events WHERE payment_id = $1 AND provider_event_id = $2 LIMIT 1`.
     `const isExactDuplicate = dupRes.rows.length > 0`.
   - Lock order (`SELECT id, offer_id, buyer_id, recipient_id, quantity, serials, status, expires_at FROM orders WHERE id = $1 FOR UPDATE`).
   - `const orderConfirmable = order.status === 'reserved' && order.expires_at > now`.
   - Call `const decision = nextPaymentState({ currentStatus: payment.status, eventType: payload.type, orderConfirmable, isExactDuplicate })`.
   - Execute `decision.action`:
     - **`'confirm_order'`**:
       - `UPDATE payments SET status = 'succeeded', updated_at = $2 WHERE id = $1 AND status = 'pending'` (assert `rowCount === 1`).
       - Generate `receiptId = 'rcpt_' + randomBytes(16).toString('base64url')`.
       - Conditional `UPDATE orders SET status = 'confirmed', confirmed_at = $2, receipt_id = $3 WHERE id = $1 AND status = 'reserved' AND expires_at > $2` (assert `rowCount === 1`).
       - `UPDATE player_offer_usage SET held = held - $3, purchased = purchased + $3 WHERE offer_id = $1 AND player_id = $2 AND held >= $3` (assert `rowCount === 1`).
       - If `order.serials !== null`:
         ```sql
         WITH target_units AS (
           SELECT offer_id, serial FROM units
           WHERE order_id = $1 AND status = 'reserved'
           ORDER BY serial ASC FOR UPDATE
         )
         UPDATE units u SET status = 'sold'
         FROM target_units t
         WHERE u.offer_id = t.offer_id AND u.serial = t.serial
         ```
         Assert `rowCount === order.quantity`.
       - `UPDATE offers SET reserved_count = reserved_count - $2, sold_count = sold_count + $2 WHERE id = $1 AND reserved_count >= $2` (assert `rowCount === 1`).
       - If `order.buyer_id !== order.recipient_id` (gift):
         - `rawGiftToken = randomBytes(32).toString('base64url')`
         - `tokenHash = createHash('sha256').update(rawGiftToken, 'utf8').digest()`
         - `claimExpiresAt = new Date(now.getTime() + config.GIFT_CLAIM_TTL_HOURS * 3_600_000)`
         - `INSERT INTO gift_claims (token_hash, order_id, expires_at) VALUES ($1, $2, $3)`
         - Lookup recipient username `SELECT username FROM users WHERE id = $1` and return `giftLinkPostCommit = { orderId: order.id, recipientUsername, rawGiftToken }` (do NOT log inside tx!).
     - **`'fail_and_release_order'`**:
       - `UPDATE payments SET status = 'failed', updated_at = $2 WHERE id = $1 AND status = 'pending'` (assert `rowCount === 1`).
       - Call `await releaseOrder(client, order.id, 'payment_failed', now)` (idempotent if order was already expired).
     - **`'mark_refund_pending'`**:
       - `UPDATE payments SET status = 'refund_pending', updated_at = $2 WHERE id = $1 AND status IN ('pending', 'failed')` (assert `rowCount === 1`).
       - If `order.status === 'reserved' && order.expires_at <= now`, call `await releaseOrder(client, order.id, 'expired', now)` so units return to stock immediately while preserving lock order `payment → order → usage → units → offer`.
     - **`'none'`**: no state mutation.
   - Append to `webhook_events`:
     ```sql
     INSERT INTO webhook_events (payment_id, provider_event_id, event_type, payload, received_at, result)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)
     ```
4. **After commit (outside tx):**
   - Log payment/order transitions (`{ orderId, paymentId, offerId, from, to, webhookResult }`).
   - If `giftLinkPostCommit`:
     ```ts
     req.log.info(
       {
         event: 'gift.link_issued',
         orderId: giftLinkPostCommit.orderId,
         recipient: giftLinkPostCommit.recipientUsername,
         claimUrl: `${config.PUBLIC_APP_URL.replace(/\/$/, '')}/gift/${giftLinkPostCommit.rawGiftToken}`,
       },
       'Gift claim link issued',
     );
     ```
   - If `decision.action === 'mark_refund_pending'` and `refundWorker` is enabled/running, trigger `refundWorker.triggerSoon()`.
   - Return `200` `{ received: true, result: decision.webhookResult }`.

---

## 7. Player Orders, Receipts & Gift Claim Routes (`apps/api/src/routes/orders.ts`)

All routes below enforce `preHandler: requireAuth`.

### 7.1 `GET /api/orders` (My purchases)
- Read `const now = clock.now()` **once**.
- Query:
  ```sql
  SELECT
    o.id, o.offer_id, off.title AS offer_title, g.slug AS game_slug, g.name AS game_name,
    off.stock_type, o.quantity, o.serials, o.amount_cents, o.status,
    o.buyer_id, o.recipient_id,
    buyer.username AS buyer_username, buyer.display_name AS buyer_display_name,
    recip.username AS recipient_username, recip.display_name AS recipient_display_name,
    o.receipt_id, o.created_at, o.expires_at, o.confirmed_at,
    p.status AS payment_status,
    gc.claimed_at AS gift_claimed_at, gc.expires_at AS gift_claim_expires_at
  FROM orders o
  JOIN offers off ON off.id = o.offer_id
  JOIN games g ON g.id = off.game_id
  JOIN users buyer ON buyer.id = o.buyer_id
  JOIN users recip ON recip.id = o.recipient_id
  LEFT JOIN payments p ON p.order_id = o.id
  LEFT JOIN gift_claims gc ON gc.order_id = o.id
  WHERE o.buyer_id = $1
     OR (o.recipient_id = $1 AND o.status = 'confirmed')
  ORDER BY o.created_at DESC, o.id DESC
  ```
- Viewer-shaped mapper (`mapOrderRowForViewer(row, viewerId, now)`):
  - `isGift = row.buyer_id !== row.recipient_id`
  - `viewerRole = !isGift ? 'self' : row.buyer_id === viewerId ? 'buyer' : 'recipient'`
  - `counterparty`: `null` if `'self'`, recipient `{ username, displayName }` if `'buyer'`, buyer `{ username, displayName }` if `'recipient'`.
  - `refundedLate = row.status !== 'confirmed' && (row.payment_status === 'refund_pending' || row.payment_status === 'refunded')`.
  - **`receiptId`**: `row.recipient_id === viewerId && row.status === 'confirmed' ? row.receipt_id : null` (**NEVER** exposed to a gift buyer!).
  - **`giftClaimStatus`**:
    - If `!isGift || row.status !== 'confirmed' || !row.gift_claim_expires_at` → `null`
    - Else if `row.gift_claimed_at !== null` → `'opened'`
    - Else if `row.gift_claim_expires_at <= now` → `'link_expired'`
    - Else → `'sent'`
  - `giftClaimedAt` / `giftClaimExpiresAt`: ISO strings when `isGift && row.status === 'confirmed'`, else `null`.
- Return `200` `MyOrdersResponse`.

### 7.2 `GET /api/orders/:id`
- Validate `:id` (UUID). Read `const now = clock.now()` **once**.
- Fetch the same joined row for `o.id = $1`.
- Authorization: allowed ONLY if `row && (row.buyer_id === req.user!.id || (row.recipient_id === req.user!.id && row.status === 'confirmed'))`. Otherwise throw `404 NOT_FOUND`.
- Return `200` `OrderDetailResponse` using `mapOrderRowForViewer(row, req.user!.id, now)`.

### 7.3 `GET /api/receipts/:id`
- Validate `:id` (`z.string().min(1).max(128)`).
- Fetch confirmed order by `o.receipt_id = $1 AND o.status = 'confirmed'` joined with `offers`, `games`, `buyer`, `recipient`.
- Authorization: allowed ONLY if `row && (req.user!.role === UserRole.ADMIN || row.recipient_id === req.user!.id)`. Otherwise throw `404 NOT_FOUND` (gift buyer and other players get `404`, never `403`).
- Return `200` `ReceiptDto` (`qrPayload: row.receipt_id`).

### 7.4 `POST /api/gifts/claim`
- Parse body with `ClaimGiftRequest`. Read `const now = clock.now()` **once**.
- `tokenHash = createHash('sha256').update(body.token, 'utf8').digest()`.
- Run ONE atomic conditional `UPDATE`:
  ```sql
  UPDATE gift_claims g
  SET claimed_at = $2
  FROM orders o
  WHERE g.token_hash = $1
    AND g.claimed_at IS NULL
    AND g.expires_at > $2
    AND o.id = g.order_id
    AND o.status = 'confirmed'
    AND o.recipient_id = $3
  RETURNING o.id AS order_id, o.receipt_id, g.claimed_at
  ```
- If `0` rows returned:
  - Follow-up read:
    ```sql
    SELECT g.claimed_at, o.recipient_id
    FROM gift_claims g
    JOIN orders o ON o.id = g.order_id
    WHERE g.token_hash = $1
    ```
  - If row exists AND `row.recipient_id === req.user!.id` AND `row.claimed_at !== null` → throw `new AppError(409, ErrorCode.ALREADY_CLAIMED, 'Gift has already been claimed')`.
  - Otherwise (unknown token, wrong user, expired link) → throw `new AppError(404, ErrorCode.GIFT_LINK_INVALID, 'Gift link is invalid or expired')`.
- If `1` row returned:
  - Log `{ event: 'gift.claimed', orderId, recipientId: req.user!.id }`.
  - Fetch full `ReceiptDto` for `order_id` and return `200` `ClaimGiftResponse`.

---

## 8. Reconciliation Helper & Admin Endpoints

### 8.1 `apps/api/src/services/invariants.ts`
Export `computeOfferInvariants(pool: pg.Pool, offerId: string): Promise<OfferInvariantsResponse | null>`:
- Open a single client and run inside `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` (remember proper `ROLLBACK`/`COMMIT` and `destroyClient` error handling on release!) so all queries read one consistent MVCC snapshot with zero locks taken:
  1. `offers`: `total_stock`, `available_count`, `reserved_count`, `sold_count`, `stock_type`, `per_player_limit`. If missing, return `null`.
  2. `orders`: `orders_reserved = COALESCE(SUM(quantity) FILTER (WHERE status = 'reserved'), 0)::int`, `orders_confirmed = COALESCE(SUM(quantity) FILTER (WHERE status = 'confirmed'), 0)::int`.
  3. `player_offer_usage`: `usage_held = COALESCE(SUM(held), 0)::int`, `usage_purchased = COALESCE(SUM(purchased), 0)::int`, `limit_violations = COUNT(*) FILTER (WHERE held + purchased > $2)::int`.
  4. If `stock_type === 'numbered'`, query `units` LEFT JOIN `orders`:
     - `units_total`, `units_available`, `units_reserved`, `units_sold`
     - `mismatched_unit_orders`: count of units where `(u.status = 'reserved' AND (o.id IS NULL OR o.status <> 'reserved')) OR (u.status = 'sold' AND (o.id IS NULL OR o.status <> 'confirmed'))`.
- Populate `diffs: string[]` for any mismatch (`counter_sum`, `reserved vs orders`, `sold vs orders`, `reserved vs usage.held`, `sold vs usage.purchased`, `limit_violations`, and for numbered: `units_total`, `units_available`, `units_reserved`, `units_sold`, `mismatched_unit_orders`).
- Return `OfferInvariantsResponse` (`ok: diffs.length === 0`).

### 8.2 Extend `apps/api/src/routes/admin.ts`
- Update `GET /api/admin/offers/:id/stock`: call `computeOfferInvariants(pool, offerId)` and include `reconcile: { ok: inv.ok, diffs: inv.diffs }` in `OfferStockResponse`.
- Add `GET /api/admin/orders` (`preHandler: adminOnly`):
  - Parse `req.query` with `AdminOrdersQuery`, read `const now = clock.now()` once.
  - Parameterized filters (`offerId`, `status`, `paymentStatus`), `COUNT(*)` + paginated `SELECT` (`ORDER BY o.created_at DESC, o.id DESC LIMIT $l OFFSET $o`).
  - Batch-fetch webhook events for all returned `payment_id`s in ONE second query (`SELECT id::text, payment_id, provider_event_id, event_type, received_at, result FROM webhook_events WHERE payment_id = ANY($1::uuid[]) ORDER BY received_at ASC, id ASC`) and group by `payment_id`.
  - Return `200` `AdminOrdersResponse`.

---

## 9. Test Controls (`apps/api/src/routes/test-controls.ts`)

Register in `server.ts` **ONLY** when `config.TEST_CONTROLS === true && clock instanceof ControllableClock`. When `TEST_CONTROLS=false`, none of these routes are mounted (requests return `404`).

Auth `preHandler` on all `/__test/*` routes:
- Read `req.headers['x-test-token']` (string).
- Compare `createHash('sha256').update(provided).digest()` vs `createHash('sha256').update(config.TEST_CONTROL_TOKEN!).digest()` using `timingSafeEqual` (constant-time, no length oracle).
- If missing or mismatch → throw `new AppError(401, ErrorCode.UNAUTHORIZED, 'Invalid test control token')`.

Endpoints:
1. `GET /__test/clock` → `200` `TestClockResponse`.
2. `POST /__test/clock/advance` → parse `TestClockAdvanceRequest`:
   - `clock.advance(body.ms)`
   - `req.log.warn({ event: 'test.clock_advanced', advanceMs: body.ms, offsetMs: clock.offsetMs(), serverTime: clock.now().toISOString() }, 'Test clock advanced')`
   - `const sweep = await sweeper.sweepNow()`
   - Return `200` `TestClockAdvanceResponse` (`expiredCount: sweep.expiredCount`).
3. `POST /__test/clock/reset`:
   - `clock.reset()`
   - `req.log.warn({ event: 'test.clock_reset', offsetMs: 0, serverTime: clock.now().toISOString() }, 'Test clock reset')`
   - Return `200` `TestClockResponse` (`offsetMs: 0`).
4. `POST /__test/players` → parse `TestCreatePlayersRequest`:
   - Read `const now = clock.now()` once.
   - Generate `count` unique ephemeral players (`id = randomUUID()`, unique `username = `${prefix}_${shortRun}_${i}``, `password_hash = '!ephemeral_test_user'` — skips scrypt!).
   - Generate `count` raw 32-byte base64url session tokens + sha256 `token_hash` buffers (`expires_at = now + SESSION_TTL_HOURS`).
   - Insert all users in ONE multi-row `INSERT INTO users ...` and all sessions in ONE multi-row `INSERT INTO sessions ...` inside `withTransaction(pool, ...)`.
   - Return `201` `TestCreatePlayersResponse` with `cookie: `${SESSION_COOKIE_NAME}=${rawToken}``.
5. `GET /__test/invariants/:offerId`:
   - Validate `:offerId` (UUID), call `computeOfferInvariants(pool, offerId)`.
   - If `null` → `404 NOT_FOUND`; else `200` `OfferInvariantsResponse`.

---

## 10. Tests to add (`apps/api/test/`)

Follow existing test conventions (`fastify.inject`, isolated temp DB per integration test file dropped in `afterAll`, zero skipped tests when `DATABASE_URL` is set).

### Unit tests (no DB required)
1. **`payment-state-machine.test.ts`**:
   - Exhaustively test every cell of `nextPaymentState` (all 5 `PayStatus` × 2 `WebhookEventType` × `orderConfirmable` × `isExactDuplicate`).
2. **`signing.test.ts`**:
   - `signCheckoutPayUrl` generates deterministic valid HMAC query params; tampering any param fails verification.
   - `verifyWebhookSignature`: valid signature passes; tampered body fails; wrong secret fails; malformed header fails; wall-clock skew `> 300s` (past or future) fails; wall-clock skew `<= 300s` passes.
3. **`sweeper.test.ts`**:
   - Uses a `ControllableClock` + controlled fake `pg.Pool` to verify:
     - Single-flight: overlapping `tick()` while one is in-flight does not start a second concurrent run.
     - **`sweepNow()` (F11):** when a scheduled tick is in-flight with an older `now`, calling `clock.advance(...)` followed by `sweepNow()` waits for the in-flight tick AND starts a fresh run that reads the NEW `clock.now()` and uses `FOR UPDATE` (without `SKIP LOCKED`).
4. **`refund-worker.test.ts`**:
   - Uses mock `pg.Pool` + mock `RefundProviderClient`:
     - Verifies provider HTTP call happens with **no checked-out pool client** (only `pool.query` before and after HTTP call).
     - Successful refund marks payment `refunded` with `refund_ref`.
     - Provider failure leaves payment `refund_pending` so a subsequent `processPendingOnce()` retries and succeeds.

### Integration tests (against real migrated + seeded temp DB)
5. **`inventory-reserve-checkout.int.test.ts`**:
   - Pooled reserve: happy path (`201`, counters `available-q, reserved+q`, `usage.held=q`); oversell (`409 SOLD_OUT`); upcoming/ended drop (`409 NOT_LIVE`); missing/invalid `Idempotency-Key` (`400 VALIDATION_FAILED`).
   - Idempotent reserve replay: two sequential and two **parallel** requests with the same `Idempotency-Key` return one `201` + one `200` with the **same `orderId`** and `held = 1`; reusing the same key on a different offer returns `409 CONFLICT`.
   - Numbered reserve: specific serials (all-or-nothing — if 1 of 2 requested serials is taken, returns `409 SERIAL_TAKEN` and holds **zero** serials!); "any available" (`quantity: 2` picks lowest available serials); serial > `totalStock` → `400 VALIDATION_FAILED`.
   - Parallel contention: 20 parallel requests from a **first-time** player (no existing `player_offer_usage` row) with distinct keys against `perPlayerLimit = 2` → exactly 2 × `201`, 18 × `409 LIMIT_EXCEEDED`, zero 5xx, invariants `ok: true`.
   - Parallel same-serial contention: 15 parallel players reserving serial #3 → 1 × `201`, 14 × `409 SERIAL_TAKEN`, zero 5xx, invariants `ok: true`.
   - Checkout: happy path (`201`, returns signed `payUrl`); double-click (sequential & parallel) returns `200` with same `paymentId` (never `500` / `23505`); unauthorized player gets `404 NOT_FOUND`; expired reservation (clock advanced past TTL, **even before sweeper runs!**) returns `409 EXPIRED`.

6. **`webhooks-refunds.int.test.ts`**:
   - Invalid / missing / tampered / stale-timestamp signature → `401 UNAUTHORIZED`, **0 rows** written to `webhook_events`, order/payment unchanged.
   - Happy confirmation: `payment.succeeded` confirms order (`status='confirmed'`, `receipt_id` starts with `rcpt_`), moves `usage` `held→purchased`, moves `units` `reserved→sold`, moves `offers` `reserved→sold`, writes `webhook_events` `result='applied'`, invariants `ok: true`.
   - Duplicate + parallel redelivery + late `payment.failed`: 3× `payment.succeeded` (2 parallel with same `eventId`, 1 more) + 1× `payment.failed` → exactly 1 confirmed order, webhook results `[applied, duplicate, duplicate, ignored_stale]`, stock unchanged.
   - `payment.failed` on pending order → payment `failed`, order `payment_failed`, stock & `usage.held` immediately released; subsequent late `payment.succeeded` → payment `refund_pending`, `webhookResult = 'late_refund'`, order stays `payment_failed`, no units move.
   - **Late payment after reservation expiry (D5):** player A reserves & checks out; clock advances past TTL; sweeper expires order and player B buys the unit; A's late `payment.succeeded` arrives → `200`, `result = 'late_refund'`, A's payment is `refund_pending`, A's order stays `expired`, B's order is untouched, invariants `ok: true`. Then running `refundWorker.processPendingOnce()` with a mock provider transitions A's payment to `refunded` with `refund_ref`.
   - Unknown `paymentId` → `200`, `result = 'unknown_payment'`, logged in `webhook_events` with `payment_id = NULL`.

7. **`orders-gifts-admin-testcontrols.int.test.ts`**:
   - **Gift end-to-end + F1/F2/F3 verification:**
     - `player1` reserves a gift for `player2` (counts toward `player2`'s limit, NOT `player1`'s!).
     - Before confirmation: `GET /api/orders` for `player1` includes the reserved gift (`viewerRole: 'buyer'`, `receiptId: null`); `GET /api/orders` and `GET /api/orders/:id` for `player2` **do NOT expose** the unconfirmed gift (`404` on `:id`).
     - Confirm via signed webhook: capture `loggerStream` and assert `gift.link_issued` log line contains `orderId`, `recipient: 'player2'`, and `claimUrl` with `/gift/<token>`.
     - After confirmation: `player1` sees `viewerRole: 'buyer'`, `giftClaimStatus: 'sent'`, **`receiptId: null`**; `player2` sees `viewerRole: 'recipient'`, **`receiptId` populated**, `giftClaimStatus: 'sent'`.
     - `GET /api/receipts/:id`: `player2` → `200`, `admin` → `200`, `player1` (gift buyer!) → `404`, `player3` → `404`.
     - **Wrong-user claim does NOT consume token (F2):** `player3` calls `POST /api/gifts/claim { token }` → `404 GIFT_LINK_INVALID`; then `player2` calls `POST /api/gifts/claim { token }` → `200` with `ReceiptDto`; then `player2` calls it again → `409 ALREADY_CLAIMED`; `player3` calling again still gets `404 GIFT_LINK_INVALID`. `player1` now sees `giftClaimStatus: 'opened'`.
     - **Expired unclaimed gift link (#7):** confirm a second gift, advance clock past `GIFT_CLAIM_TTL_HOURS`, verify `player2` claiming gets `404 GIFT_LINK_INVALID`, `player1` sees `giftClaimStatus: 'link_expired'`, and ownership/stock/`player2`'s usage limit are unchanged.
     - **Late-refunded gift (F1):** `player1` reserves gift for `player2`, checks out, expires via clock advance, late `payment.succeeded` arrives → `player1` sees `refundedLate: true` in `GET /api/orders`; `player2` still sees nothing (`404` on `:id`) and `player2`'s limit is `0`.
   - **Admin orders & reconcile:**
     - `GET /api/admin/offers/:id/stock` returns `reconcile: { ok: true, diffs: [] }`.
     - `GET /api/admin/orders` returns orders with `payment` + full `webhookEvents` history and supports `offerId`/`status`/`paymentStatus` filters; non-admin gets `403`.
   - **Test controls:**
     - When `TEST_CONTROLS=false`, `/__test/clock` returns `404`.
     - When `TEST_CONTROLS=true`, missing/wrong `X-Test-Token` returns `401`.
     - `GET /__test/clock`, `POST /__test/clock/advance` (advances clock + synchronously sweeps expired reservation + logs `WARN`), `POST /__test/clock/reset` (resets offset to `0` + logs `WARN`), `POST /__test/players` (creates N players with working session cookies), `GET /__test/invariants/:offerId` (`ok: true`, `diffs: []`).

Update existing test fixtures (`makeConfig` in the 8 test files + `admin-offers.int.test.ts` if it strictly checks `OfferStockResponse` keys) so every existing test passes with zero skipped tests.

---

## 11. Verification (run all of it, report actual output)

```bash
# Static checks & build
pnpm typecheck
pnpm format:check
pnpm build

# Ensure local .env has PAYMENTS_PUBLIC_URL and PAYMENTS_INTERNAL_URL (update or re-bootstrap if needed)
grep -E 'PAYMENTS_(PUBLIC|INTERNAL)_URL' .env

# Bring up stack with updated image
docker compose up --build -d --wait

# Quick live smoke checks against http://localhost:8080
curl -fsS http://localhost:8080/api/health
# Verify /__test/clock requires X-Test-Token
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8080/__test/clock          # 401
source .env && curl -fsS -H "X-Test-Token: $TEST_CONTROL_TOKEN" http://localhost:8080/__test/clock

# Proof smoke test + full unit & DB integration suite
docker compose --profile test run --rm proof-tests
set -a && source .env && set +a && pnpm test

# Hygiene
git status --porcelain
docker compose down
```

**Acceptance criteria:**
- Every command above passes with zero errors and zero skipped tests.
- `pnpm typecheck && pnpm test && pnpm format:check` all pass cleanly.
- No files outside Step 4 scope (`apps/payments-mock`, `apps/web`) were modified.
- Preserve existing entries in `AI_LOG.md` and append this Step 4 prompt verbatim at the end.

---

## 12. Commits (in this order, conventional messages, no squash, no push)

1. `feat(shared): add step 4 reservation, payment, webhook, gift, admin and test control schemas`
2. `feat(api): add payment URL config and Step 3 error/boot hardening`
3. `feat(api): add webhook/checkout HMAC signing and pure payment state machine`
4. `feat(api): add inventory reservation, release transition and idempotent checkout`
5. `feat(api): add reservation sweeper with sweepNow and background refund worker`
6. `feat(api): add payment webhook endpoint with confirmation, late refund and gift issuance`
7. `feat(api): add viewer-shaped orders, receipts and atomic gift claim endpoints`
8. `feat(api): add offer invariant reconciliation, admin orders and /__test controls`
9. `test(api): add unit and integration tests for inventory, webhooks, gifts, admin and test controls`
10. `docs: append step 4 prompt to AI_LOG.md`

---

## 13. Explicitly out of scope (do not implement)

Mock payment provider routes (`apps/payments-mock` pay page, `/simulate`, `/refunds` — Step 5), the 4 black-box proof tests (`tests/proof/01..04`) and custom reporter / `scripts/verify.sh` / verify skills (Step 6), React web UI & back-office pages (`apps/web` — Steps 7–8), `DECISIONS.md` (Step 9).

---

## 14. Final report format

1. **Files created / modified**, grouped by area.
2. **Commands run**, each with pass/fail and relevant output.
3. **Deviations** from this prompt, each with the reason.
4. **Open issues / risks** for Step 5 (`payments-mock`) and Step 6 (proof tests).

Afret implementation use /test-audit 
````


### Prompt 2
`/goal` 
Address proposed fixes and add missing test cases

After each fix and a new test case run `/test-audit`  to make sure no new issue comes up.


## Conversation: DropVault Step 5 Mock Payment Provider

### Prompt 1
````
/goal 
# Prompt — DropVault Step 5: Mock Payment Provider (`apps/payments-mock`)

> Copy everything below the line into the coding agent as one prompt. It is self-contained: the agent does not need the planning conversation.

---

You are implementing **step 5 (mock payment provider)** of **DropVault** in `/Users/admin/Projects/DropVault`. Steps 1–4 (workspace skeleton, Docker stack, schema/seed, API core, inventory reservations, idempotent checkout, sweeper/`sweepNow()`, HMAC webhook handler, auto-refund worker, viewer-shaped orders/receipts/gift claim, admin orders/reconcile, and `/__test/*` controls) are already committed on `main` (`07163c5`). Read `AGENTS.md` first and follow every rule in it.

Your job in this step is to turn `apps/payments-mock` from a `/health`-only skeleton into a complete, deterministic mock payment provider that pairs with `apps/api` and directly powers Step 6's proof tests and Step 7's browser checkout flow:
1. Add `@dropvault/shared` workspace dependency to `apps/payments-mock` and add simulation/delivery DTOs to `packages/shared/src/index.ts`.
2. Implement checkout pay-URL signature verification and webhook HMAC-SHA256 signing matching `apps/api/src/payments/signing.ts` byte-for-byte.
3. Implement in-memory bounded delivery log & idempotent refund store.
4. Implement `POST /refunds` (protected by `x-api-key`, idempotent by `idempotency-key` header) matching `apps/api/src/jobs/refunds.ts` (`HttpRefundProviderClient`).
5. Implement `POST /simulate` (protected by `x-api-key`, `mode: 'sync' | 'async'`, sequential + `parallelGroup` concurrent deliveries, custom `eventId`, `delayMs`, `tamperSignature`, `x-request-id` propagation).
6. Implement `GET /deliveries/:paymentId` (protected by `x-api-key`) for inspecting recorded deliveries.
7. Implement the interactive mock pay page (`GET /pay` + `POST /pay/action`) supporting **succeed**, **fail**, **slow** (immediate redirect + delayed webhook so the order page visibly waits for the webhook), **chaos** (parallel exact duplicate + 3rd duplicate + late fail + tampered signature), individual manual webhook triggers, and an on-page **Delivery Log** table.
8. Add `PROVIDER_API_KEY` to the `proof-tests` service in `compose.yaml` so Step 6 proof tests can authenticate to `POST /simulate`.
9. Add hermetic unit/route tests in `apps/payments-mock/test/` and verify the full `api ↔ payments-mock` live round-trip (checkout → webhook confirm + late payment → auto-refund) on the running `docker compose` stack.

No proof tests (`tests/proof/01..04`) or verify skills (Step 6), and no `apps/web` UI changes (Steps 7–8) in this step.

---

## 0. Ground rules for this task

- **Minimal, scoped diff.** Touch only `packages/shared`, `apps/payments-mock`, `compose.yaml` (1 env line on `proof-tests`), and `AI_LOG.md`. Do not modify `apps/api` or `apps/web`.
- **Exact cryptographic & payload parity with `apps/api`:**
  - Read `apps/api/src/payments/signing.ts`, `apps/api/src/routes/webhooks.ts`, and `apps/api/src/jobs/refunds.ts` before writing code so every header, canonical string, and JSON field matches verbatim.
  - Checkout pay URL canonical string: `buildCheckoutPayUrlCanonical({ paymentId, orderId, amountCents, expiresAt, returnUrl })` from `@dropvault/shared`, signed with `WEBHOOK_SECRET` (HMAC-SHA256 hex).
  - Webhook signature header: `X-Signature: t=<unixSec>,v1=<hmacHex>` where `v1 = HMAC-SHA256(WEBHOOK_SECRET, buildWebhookSignaturePayload(timestampSec, rawBody))` using real wall-clock `Math.floor(Date.now() / 1000)`.
- **Security & hygiene:**
  - Verify `x-api-key` with SHA-256 + `timingSafeEqual` (constant-time, no length oracle).
  - Verify `sig` on BOTH `GET /pay` and `POST /pay/action` with `timingSafeEqual` before rendering or acting — never redirect to an unsigned `returnUrl` (prevents open redirects), and validate `returnUrl` protocol is `http:` or `https:`.
  - HTML-escape every interpolated value on `/pay` (zero XSS).
  - Add `'req.headers["x-api-key"]'` to pino `redact` in `apps/payments-mock/src/http/server.ts`. Never log `WEBHOOK_SECRET` or `PROVIDER_API_KEY`.
  - Set `Cache-Control: no-store` on all responses.
- **No leaked timers:** Track every pending `setTimeout` (`slow` / `async` simulate) and clear them in `app.addHook('onClose', ...)` so `app.close()` exits immediately.
- **Verify before claiming.** Run every command in §8 and report actual output.
- **Stop when stuck.** If the same failure occurs twice or a contract conflicts with `apps/api`, stop and report.
- **Real commit history.** Make small conventional commits as listed in §9. Do not squash, do not push.

---

## 1. Shared schemas (`packages/shared/src/index.ts`) & package wiring

Keep `@dropvault/shared` 100% browser-safe (no `node:*` imports). Add:

```ts
export const SimulateWebhookStep = z.object({
  type: WebhookEventTypeSchema,
  eventId: z.string().trim().min(1).max(128).optional(),
  delayMs: z.number().int().min(0).max(30_000).default(0),
  tamperSignature: z.boolean().default(false),
  parallelGroup: z.string().trim().min(1).max(64).optional(),
});

export type SimulateWebhookStep = z.infer<typeof SimulateWebhookStep>;

export const SimulatePaymentRequest = z.object({
  paymentId: z.string().uuid(),
  amountCents: z.number().int().positive().max(PG_INT4_MAX),
  mode: z.enum(['sync', 'async']).default('sync'),
  script: z.array(SimulateWebhookStep).min(1).max(20),
});

export type SimulatePaymentRequest = z.infer<typeof SimulatePaymentRequest>;

export const MockDeliveryRecordDto = z.object({
  id: z.string().uuid(),
  paymentId: z.string().uuid(),
  eventId: z.string(),
  type: WebhookEventTypeSchema,
  tampered: z.boolean(),
  requestId: z.string(),
  sentAt: z.string().datetime(),
  durationMs: z.number().int().nonnegative(),
  httpStatus: z.number().int().nullable(),
  apiResult: z.string().nullable(),
  error: z.string().nullable(),
});

export type MockDeliveryRecordDto = z.infer<typeof MockDeliveryRecordDto>;

export const SimulatePaymentSyncResponse = z.object({
  paymentId: z.string().uuid(),
  mode: z.literal('sync'),
  deliveries: z.array(MockDeliveryRecordDto),
});

export type SimulatePaymentSyncResponse = z.infer<typeof SimulatePaymentSyncResponse>;

export const SimulatePaymentAsyncResponse = z.object({
  paymentId: z.string().uuid(),
  mode: z.literal('async'),
  scheduledCount: z.number().int().positive(),
});

export type SimulatePaymentAsyncResponse = z.infer<typeof SimulatePaymentAsyncResponse>;

export const MockDeliveriesResponse = z.object({
  paymentId: z.string().uuid(),
  deliveries: z.array(MockDeliveryRecordDto),
});

export type MockDeliveriesResponse = z.infer<typeof MockDeliveriesResponse>;
```

Add `@dropvault/shared` as a workspace dependency of `@dropvault/payments-mock`:
- `pnpm --filter @dropvault/payments-mock add @dropvault/shared@workspace:*` (ensure `pnpm-lock.yaml` updates cleanly and `pnpm -r build` succeeds).

---

## 2. Signing & Auth Helpers (`apps/payments-mock/src/signing.ts`)

1. **`verifyCheckoutPayParams(secret: string, params: { paymentId: string; orderId: string; amountCents: number; expiresAt: string; returnUrl: string; sig: string }): boolean`**
   - Validate `sig` matches `/^[0-9a-f]{64}$/i`.
   - Validate `returnUrl` parses via `new URL(params.returnUrl)` and `url.protocol === 'http:' || url.protocol === 'https:'`.
   - Compute `expected = createHmac('sha256', secret).update(buildCheckoutPayUrlCanonical(params), 'utf8').digest()`.
   - Decode `provided = Buffer.from(params.sig, 'hex')`.
   - Return `expected.length === provided.length && timingSafeEqual(expected, provided)`.

2. **`signWebhookHeader(secret: string, rawBody: string, timestampSec: number, options?: { tamper?: boolean }): string`**
   - Compute `v1 = createHmac('sha256', secret).update(buildWebhookSignaturePayload(timestampSec, rawBody), 'utf8').digest('hex')`.
   - If `options?.tamper`: flip the first hex character (`v1[0] === '0' ? '1' : '0'`) + `v1.slice(1)` so the header keeps valid `t=...,v1=<64-hex>` syntax while failing HMAC verification (`401`) on `apps/api`.
   - Return `t=${timestampSec},v1=${finalV1}`.

3. **`verifyApiKey(provided: string | undefined, expected: string): boolean`**
   - If `!provided`, return `false`.
   - Compare `createHash('sha256').update(provided, 'utf8').digest()` vs `createHash('sha256').update(expected, 'utf8').digest()` with `timingSafeEqual`.

---

## 3. Webhook Dispatcher & In-Memory Store (`apps/payments-mock/src/state.ts` & `apps/payments-mock/src/dispatcher.ts`)

### 3.1 `MockStore` (`apps/payments-mock/src/state.ts`)
- **Deliveries:** bounded in-memory log (e.g., max `2000` total entries, oldest evicted when full) indexed/queryable by `paymentId` in chronological insertion order (`getDeliveries(paymentId)`).
- **Refunds:** in-memory `Map<string, { idempotencyKey: string; paymentId: string; amountCents: number; refundRef: string; createdAt: string }>` keyed by `idempotencyKey` (bounded at e.g. `10_000` entries; oldest evicted if exceeded).
  - `createOrGetRefund({ idempotencyKey, paymentId, amountCents })`:
    - If `idempotencyKey` exists:
      - If `existing.paymentId === paymentId && existing.amountCents === amountCents`: return `{ status: 'replay', refundRef: existing.refundRef }`.
      - Else: return `{ status: 'conflict' }`.
    - Otherwise: generate `refundRef = 'rfnd_' + randomBytes(12).toString('base64url')`, insert, return `{ status: 'created', refundRef }`.

### 3.2 `WebhookDispatcher` (`apps/payments-mock/src/dispatcher.ts`)
- Constructor accepts `{ config, store, logger, fetchFn = fetch, nowMs = () => Date.now() }` (injectable `fetchFn` and `nowMs` keep tests fast and hermetic).
- Tracks active async timers (`Set<NodeJS.Timeout>`) and in-flight async tasks (`Set<Promise<void>>`) so `close()` clears pending timers and awaits cleanly without hanging process exit.
- `groupSteps(script: SimulateWebhookStep[])`:
  - Consecutive steps with the same non-undefined `parallelGroup` are grouped into one batch (executed concurrently via `Promise.all`).
  - All other steps form single-item batches executed sequentially in array order.
- `deliverStep({ paymentId, amountCents, step, requestId })`:
  - If `step.delayMs > 0`, sleep with a cancellable timer registered in `activeTimers` (if `close()` runs during sleep, abort cleanly without sending).
  - `eventId = step.eventId ?? 'evt_' + randomUUID()`.
  - `payload: PaymentWebhookPayload = { eventId, type: step.type, paymentId, amountCents }`.
  - `rawBody = JSON.stringify(payload)`.
  - `sigHeader = signWebhookHeader(config.WEBHOOK_SECRET, rawBody, Math.floor(nowMs() / 1000), { tamper: step.tamperSignature })`.
  - `POST ${config.API_INTERNAL_URL.replace(/\/$/, '')}/api/webhooks/payments` with:
    - `content-type: application/json`
    - `x-signature: ${sigHeader}`
    - `x-request-id: ${requestId}`
    - `signal: AbortSignal.timeout(10_000)`
  - Capture `httpStatus`, `durationMs`, and parse `apiResult` from JSON response (`body.result` on 2xx or `body.code` on error; fallback `null` if non-JSON), or `error` string on network/timeout failure.
  - Record `MockDeliveryRecordDto` in `store`, log `{ event: 'provider.webhook_delivered', paymentId, eventId, type: step.type, tampered: step.tamperSignature, httpStatus, apiResult, durationMs, requestId }`, and return the record.
- `runScriptSync({ paymentId, amountCents, script, requestId }): Promise<MockDeliveryRecordDto[]>`:
  - Runs each grouped batch in order (`Promise.all` inside parallel batches), flattens and returns all `MockDeliveryRecordDto` entries.
- `runScriptAsync({ paymentId, amountCents, script, requestId }): void`:
  - Starts `runScriptSync(...)` in the background, tracks it in `inFlightAsync`, catches & logs any unexpected error so it never becomes an unhandled rejection.

---

## 4. API Routes (`apps/payments-mock/src/routes/api.ts`)

All JSON routes below return `{ code, message, requestId }` (`ErrorBody`) on error and enforce `x-api-key` via a shared `requireApiKey` preHandler (`401 UNAUTHORIZED` on missing/invalid key).

1. **`POST /refunds`** (`preHandler: requireApiKey`)
   - Require `idempotency-key` header (non-empty trimmed string, `1..128` chars; missing/invalid → `400 VALIDATION_FAILED`).
   - Parse body with `ProviderRefundRequest` (`{ paymentId, amountCents }`).
   - Call `store.createOrGetRefund({ idempotencyKey, paymentId: body.paymentId, amountCents: body.amountCents })`:
     - `'conflict'` → `409 CONFLICT` (`'Idempotency-Key already used for a different refund'`).
     - `'created'` → log `{ event: 'provider.refund_created', paymentId: body.paymentId, amountCents: body.amountCents, refundRef }`, return `201` `{ refundRef, status: 'refunded' }` (`ProviderRefundResponse`).
     - `'replay'` → return `200` `{ refundRef, status: 'refunded' }` (`ProviderRefundResponse`).

2. **`POST /simulate`** (`preHandler: requireApiKey`)
   - Parse body with `SimulatePaymentRequest`.
   - Use `req.id` (which is already validated as UUID via `genReqId`) as the propagated `x-request-id`.
   - If `body.mode === 'sync'`:
     - `const deliveries = await dispatcher.runScriptSync({ paymentId: body.paymentId, amountCents: body.amountCents, script: body.script, requestId: req.id })`.
     - Return `200` `SimulatePaymentSyncResponse`.
   - If `body.mode === 'async'`:
     - `dispatcher.runScriptAsync({ ... })`.
     - Return `202` `SimulatePaymentAsyncResponse` (`{ paymentId: body.paymentId, mode: 'async', scheduledCount: body.script.length }`).

3. **`GET /deliveries/:paymentId`** (`preHandler: requireApiKey`)
   - Validate `:paymentId` as UUID (`400 VALIDATION_FAILED` if invalid).
   - Return `200` `MockDeliveriesResponse` (`{ paymentId, deliveries: store.getDeliveries(paymentId) }`).

---

## 5. Interactive Pay Page (`apps/payments-mock/src/routes/pay.ts`)

Register a scoped `application/x-www-form-urlencoded` content-type parser (pure Node `new URLSearchParams(body)` → `Object.fromEntries(...)`, zero new npm packages).

### 5.1 Query / Form validation schema
```ts
const PayParamsSchema = z.object({
  paymentId: z.string().uuid(),
  orderId: z.string().uuid(),
  amountCents: z.coerce.number().int().positive().max(2_147_483_647),
  expiresAt: z.string().datetime({ offset: true }),
  returnUrl: z.string().url(),
  requestId: z.string().uuid().optional(),
  sig: z.string().min(64).max(64),
});
```
Helper verifies `PayParamsSchema` AND `verifyCheckoutPayParams(config.WEBHOOK_SECRET, params)`. If invalid, return `400` with `Content-Type: text/html; charset=utf-8` showing a clear "Invalid or tampered payment link" error page (do NOT include `returnUrl` as a link when signature fails!).

### 5.2 `GET /pay`
Render clean, self-contained HTML (`Content-Type: text/html; charset=utf-8`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`) with:
- Header: **DropVault Mock Payment Provider** (clearly marked as test/mock provider).
- Summary card: formatted USD amount (`$${(amountCents / 100).toFixed(2)}`), `paymentId`, `orderId`, reservation `expiresAt`.
- Primary checkout actions (HTML `<form method="post" action="/pay/action">` with signed hidden inputs):
  - **Succeed & Return** (`action=succeed`): delivers `payment.succeeded` synchronously, then redirects to `returnUrl`.
  - **Fail & Return** (`action=fail`): delivers `payment.failed` synchronously, then redirects to `returnUrl`.
  - **Slow Succeed (3s delay) & Return** (`action=slow`): redirects to `returnUrl` immediately, delivers `payment.succeeded` after `3000`ms (lets the player/reviewer watch DropVault's order page wait for the webhook!).
  - **Chaos Script (Stay Here)** (`action=chaos`): delivers `payment.succeeded` ×2 in parallel (same `eventId`), then `payment.succeeded` (same `eventId`), then late `payment.failed`, plus a tampered-signature `payment.succeeded`; stays on `/pay` (PRG `303` redirect back to `/pay?<signed query>`) so all 5 results appear in the Delivery Log below!
- Secondary "Manual Webhook Triggers (Stay Here)" buttons for live demo/review flexibility:
  - **Send Succeeded** (`action=stay_succeed`)
  - **Send Failed** (`action=stay_fail`)
  - **Send Tampered** (`action=stay_tampered`)
- **Return to DropVault without paying** link (`<a href="...">`) pointing to verified `returnUrl` (proves returning without a webhook never confirms an order).
- **Webhook Delivery Log** table for this `paymentId` (`store.getDeliveries(paymentId)`): columns `#`, `Time`, `Event ID`, `Type`, `Tampered`, `HTTP`, `API Result`, `Duration`, `Request ID`. All values passed through `escapeHtml()`.

### 5.3 `POST /pay/action`
- Parse form body with `PayParamsSchema.extend({ action: z.enum(['succeed', 'fail', 'slow', 'chaos', 'stay_succeed', 'stay_fail', 'stay_tampered']), slowDelayMs: z.coerce.number().int().min(100).max(15_000).optional() })`.
- Verify `verifyCheckoutPayParams(...)`; on failure return `400` HTML error page.
- Resolve `requestId`: use validated `params.requestId ?? req.id`.
- Build `selfPayUrl` (reconstructed `/pay?...` with the same signed query params) for PRG stay-on-page redirects.
- Execute action:
  - `succeed`: `await dispatcher.runScriptSync({ ..., script: [{ type: 'payment.succeeded', delayMs: 0, tamperSignature: false }] })` → `reply.redirect(params.returnUrl, 303)`.
  - `fail`: `await dispatcher.runScriptSync({ ..., script: [{ type: 'payment.failed', delayMs: 0, tamperSignature: false }] })` → `reply.redirect(params.returnUrl, 303)`.
  - `slow`: `dispatcher.runScriptAsync({ ..., script: [{ type: 'payment.succeeded', delayMs: params.slowDelayMs ?? 3000, tamperSignature: false }] })` → `reply.redirect(params.returnUrl, 303)` **immediately** (before the webhook fires!).
  - `chaos`:
    ```ts
    const dupEventId = `evt_chaos_${randomUUID()}`;
    await dispatcher.runScriptSync({
      paymentId: params.paymentId,
      amountCents: params.amountCents,
      requestId,
      script: [
        { type: WebhookEventType.PAYMENT_SUCCEEDED, eventId: dupEventId, delayMs: 0, tamperSignature: false, parallelGroup: 'dup' },
        { type: WebhookEventType.PAYMENT_SUCCEEDED, eventId: dupEventId, delayMs: 0, tamperSignature: false, parallelGroup: 'dup' },
        { type: WebhookEventType.PAYMENT_SUCCEEDED, eventId: dupEventId, delayMs: 0, tamperSignature: false },
        { type: WebhookEventType.PAYMENT_FAILED, delayMs: 0, tamperSignature: false },
        { type: WebhookEventType.PAYMENT_SUCCEEDED, delayMs: 0, tamperSignature: true },
      ],
    });
    ```
    → `reply.redirect(selfPayUrl, 303)`.
  - `stay_succeed` / `stay_fail` / `stay_tampered`: run the single corresponding delivery synchronously → `reply.redirect(selfPayUrl, 303)`.

---

## 6. Server Wiring & Compose Update

### 6.1 `apps/payments-mock/src/http/server.ts`
- Add `'req.headers["x-api-key"]'` to pino `redact`.
- Set `Cache-Control: no-store` in `onSend` hook.
- Add typed error handler (`AppError`, `ZodError`, Fastify 4xx parse errors → `ErrorBody`, fallback `500 INTERNAL` without leaking stack/secrets) and `404 NOT_FOUND` handler.
- Allow optional `fetchFn` and `nowMs` in `buildServer(config, options)` for clean hermetic tests.
- Register `api` routes (`/refunds`, `/simulate`, `/deliveries/:paymentId`) and `pay` routes (`/pay`, `/pay/action`).
- Register `app.addHook('onClose', async () => { await dispatcher.close(); })`.

### 6.2 `compose.yaml`
- Under `services.proof-tests.environment`, add:
  ```yaml
  PROVIDER_API_KEY: ${PROVIDER_API_KEY:?run ./scripts/bootstrap.sh}
  ```
  (No other `compose.yaml` changes needed.)

---

## 7. Tests to add (`apps/payments-mock/test/`)

Follow the existing `node:test` + `node:assert/strict` convention used by `apps/payments-mock/test/config.test.ts` and `health.test.ts`.

1. **`signing.test.ts`**:
   - Checkout pay-URL signature verifies valid params and rejects tampering of each field (`paymentId`, `orderId`, `amountCents`, `expiresAt`, `returnUrl`, `sig`, wrong secret) and rejects `javascript:` / non-http(s) `returnUrl`.
   - `signWebhookHeader` produces exact `t=<unix>,v1=<64-hex>` matching HMAC-SHA256 over `${t}.${rawBody}`; `tamper: true` preserves 64-hex format and produces a different digest.
   - `verifyApiKey` accepts exact match and rejects empty, shorter, longer, and mismatched keys.

2. **`refunds.test.ts`**:
   - Missing or wrong `x-api-key` → `401 UNAUTHORIZED` (`ErrorBody`).
   - Missing `idempotency-key` → `400 VALIDATION_FAILED`.
   - Invalid body (`paymentId` not UUID, `amountCents <= 0`) → `400 VALIDATION_FAILED`.
   - First valid `POST /refunds` → `201` with `ProviderRefundResponse` (`refundRef` starting with `rfnd_`, `status: 'refunded'`).
   - Repeat with same `idempotency-key` and same payload → `200` with **identical** `refundRef`.
   - Repeat with same `idempotency-key` and different `paymentId` or `amountCents` → `409 CONFLICT`.
   - Pino log redaction check (via `loggerStream`): `x-api-key` value never appears in logs.

3. **`simulate.test.ts`** (using injectable `fetchFn`):
   - Missing or wrong `x-api-key` → `401 UNAUTHORIZED`.
   - `mode: 'sync'` executes steps in order, awaits all HTTP responses before returning `200`, sends valid `x-signature` (verifiable with `WEBHOOK_SECRET`), propagates `x-request-id`, and records entries in `GET /deliveries/:paymentId`.
   - `parallelGroup` fires grouped deliveries concurrently (verify with a deferred gate inside `fetchFn` that both requests are in-flight simultaneously before resolving!) with identical `eventId`, then executes subsequent sequential steps only after the parallel batch completes.
   - `tamperSignature: true` sends an invalid `v1` signature and records the `401` response in `deliveries`.
   - Network failure / non-2xx from `fetchFn` is captured cleanly in `MockDeliveryRecordDto` (`error` / `httpStatus`) without crashing `/simulate`.
   - `mode: 'async'` returns `202` immediately before delayed step runs, and `app.close()` cancels pending timers cleanly with no hanging handles.

4. **`pay-page.test.ts`** (using injectable `fetchFn`):
   - `GET /pay` with valid signed params → `200`, `text/html`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, shows formatted amount, all action buttons (`succeed`, `fail`, `slow`, `chaos`), and Delivery Log section.
   - `GET /pay` with tampered `sig` or tampered `amountCents` or tampered `returnUrl` → `400` error HTML (does not render untrusted `returnUrl`).
   - `POST /pay/action` with invalid `sig` → `400` and zero webhook calls.
   - `POST /pay/action` `action=succeed` → sends signed `payment.succeeded`, returns `303` with `Location: <returnUrl>`.
   - `POST /pay/action` `action=fail` → sends signed `payment.failed`, returns `303` with `Location: <returnUrl>`.
   - `POST /pay/action` `action=slow` (with `slowDelayMs=100`) → returns `303` **immediately** before `fetchFn` is called, then webhook fires after ~100ms (verify delivery recorded!).
   - `POST /pay/action` `action=chaos` → fires all 5 deliveries (including parallel duplicate + late fail + tampered), returns `303` back to `/pay?...`, and a subsequent `GET /pay?...` displays all 5 entries in the HTML Delivery Log table.

---

## 8. Verification (run all of it, report actual output)

```bash
# Static checks & unit/integration tests
pnpm typecheck
pnpm format:check
pnpm build
pnpm --filter @dropvault/payments-mock test

# Rebuild & start full compose stack
docker compose up --build -d --wait

# 1. Verify payments-mock health + auth guard on /refunds and /simulate
curl -fsS http://localhost:4000/health
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'content-type: application/json' \
  -d '{}' http://localhost:4000/refunds                                          # 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'content-type: application/json' \
  -d '{}' http://localhost:4000/simulate                                         # 401

# 2. Live end-to-end smoke: reserve -> checkout -> GET /pay -> POST /simulate (sync) -> order confirmed!
# Also verify late payment -> API auto-refund worker calls payments-mock POST /refunds -> payment becomes 'refunded' with refund_ref!
# (Run a quick curl or one-off node script against http://localhost:8080 and http://localhost:4000 using .env secrets, then reset clock to 0 if advanced and verify GET /api/health has clockOffsetMs: 0!)

# 3. Run existing proof smoke test + full test suite
docker compose --profile test run --rm proof-tests
set -a && source .env && set +a && pnpm test

# Hygiene
git status --porcelain
docker compose down
```

**Acceptance criteria:**
- Every command above passes with zero errors and zero skipped tests.
- Live end-to-end checkout → `payments-mock` `/pay` (200 HTML) → `/simulate` (`payment.succeeded`) confirms the order in Postgres.
- Live end-to-end late payment triggers `apps/api`'s background `RefundWorker` to call `http://payments-mock:4000/refunds` and transition the payment to `refunded` with a real `rfnd_...` `refund_ref`.
- `GET /api/health` shows `clockOffsetMs: 0` at the end.
- `pnpm typecheck && pnpm test && pnpm format:check` all pass cleanly.
- No files outside Step 5 scope (`apps/api`, `apps/web`) were modified.
- Preserve existing entries in `AI_LOG.md` and append this Step 5 prompt verbatim at the end.

---

## 9. Commits (in this order, conventional messages, no squash, no push)

1. `feat(shared): add mock payment simulation and delivery DTO schemas`
2. `feat(payments-mock): add @dropvault/shared dep, signing helpers, store and webhook dispatcher`
3. `feat(payments-mock): add authenticated /refunds, /simulate and /deliveries endpoints`
4. `feat(payments-mock): add signed interactive /pay page with succeed/fail/slow/chaos and delivery log`
5. `chore(compose): pass PROVIDER_API_KEY to proof-tests service`
6. `test(payments-mock): add unit and route tests for signing, refunds, simulate and pay page`
7. `docs: append step 5 prompt to AI_LOG.md`

---

## 10. Explicitly out of scope (do not implement)

Proof tests `01`–`04`, custom Vitest proof reporter, `scripts/verify.sh`, `.agents/skills/verify-dropvault/SKILL.md` / `.claude/skills/verify-dropvault/SKILL.md` (Step 6), React web UI & back-office pages (`apps/web` — Steps 7–8), `DECISIONS.md` (Step 9).

---

## 11. Final report format

1. **Files created / modified**, grouped by area.
2. **Commands run**, each with pass/fail and relevant output (including the live `api ↔ payments-mock` confirm and auto-refund outputs).
3. **Deviations** from this prompt, each with the reason.
4. **Open issues / risks** for Step 6 (proof tests & verify skill).


When you finish implementation, validate it with using `/test-audit` 
````


### Prompt 2
````
/goal 
Address proposed fixes and add missing test cases

After each fix and a new test case run /test-audit st-audit to make sure no new issue comes up.
````


### Prompt 3
````
/goal 
Address proposed fixes and add missing test cases

After each fix and a new test case run /test-audit st-audit to make sure no new issue comes up.
````

## DropVault Pre-Step 6 Hardening Fixes

### Prompt 1
````
/goal 
# Prompt — DropVault Pre-Step-6 Hardening Fixes (Adversarial Review)

> Copy everything below the line into the coding agent as one prompt. It is self-contained: the agent does not need the review conversation.

---

You are applying 5 focused hardening fixes in `/Users/admin/Projects/DropVault` identified during the adversarial review of Steps 4–5 (HEAD `b862426`). Read `AGENTS.md` first and follow every rule in it.

No new features, no schema changes, no Step 6 proof tests or UI work. Keep diffs minimal, scoped, and backed by regression tests.

---

## Fixes to apply

### 1. [Risk] Single MVCC snapshot for `GET /api/admin/offers/:id/stock`
- **Problem:** `apps/api/src/routes/admin.ts` queries `offers` outside a transaction and then calls `computeOfferInvariants(pool, offerId)` which starts a separate `REPEATABLE READ READ ONLY` transaction and queries `offers` a second time. Under a live drop (2 s polling), the returned counters and `reconcile` badge can reflect two different snapshots, and each poll acquires two pool connections instead of one.
- **Fix:**
  - In `apps/api/src/services/invariants.ts`, add `opens_at, ends_at` to the existing `SELECT ... FROM offers` inside the `REPEATABLE READ READ ONLY` transaction.
  - Export `computeOfferStockSnapshot(pool: pg.Pool, offerId: string): Promise<{ invariants: OfferInvariantsResponse; opensAt: Date; endsAt: Date } | null>`, and implement `computeOfferInvariants(pool, offerId)` as a thin wrapper returning `snapshot?.invariants ?? null` (so `/__test/invariants/:offerId` and `OfferInvariantsResponse` remain unchanged).
  - In `apps/api/src/routes/admin.ts`, update `GET /api/admin/offers/:id/stock` to call only `computeOfferStockSnapshot(pool, offerId)` (remove the separate pre-query) and build `OfferStockResponse` from `snapshot.invariants.counters`, `snapshot.opensAt`, `snapshot.endsAt`, and `snapshot.invariants.ok / diffs`.
- **Regression test:** Add a test in `apps/api/test/admin-offers.int.test.ts` (or a focused unit test on the handler / `computeOfferStockSnapshot`) verifying `GET /api/admin/offers/:id/stock` acquires only a single pool transaction/snapshot and derives `available/reserved/sold`, `dropState`, and `reconcile` consistently from that snapshot.

### 2. [Risk] Fast, abortable shutdown for `RefundWorker`
- **Problem:** During `docker compose down`, `api` and `payments-mock` receive `SIGTERM` concurrently. `RefundWorker.stop()` awaits `this.inFlight` while `processPendingOnce()` loops sequentially over up to 50 rows without checking a stopping flag or aborting outbound `fetch`, risking up to `50 × 5s` shutdown hang (`SIGKILL` past Docker's 10 s grace period).
- **Fix:**
  - In `apps/api/src/jobs/refunds.ts`:
    - Add optional `signal?: AbortSignal` to `RefundProviderClient.refundPayment(...)`.
    - In `HttpRefundProviderClient.refundPayment(...)`, pass `signal: params.signal ? AbortSignal.any([params.signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs)` to `fetch`.
    - In `RefundWorker`, track `private stopping = false` and `private stopController = new AbortController()`.
    - In `start()`: reset `this.stopping = false`; if `this.stopController.signal.aborted`, create a fresh `AbortController`.
    - In `stop()`: set `this.stopping = true`, `this.enabled = false`, clear `this.timer`, call `this.stopController.abort()`, then await `this.inFlight`.
    - In `processPendingOnce()`: check `if (this.stopping) break;` at the top of the loop; pass `signal: this.stopController.signal` to `this.provider.refundPayment(...)`; if an error occurs while `this.stopping` (or `this.stopController.signal.aborted`), break out cleanly without continuing to remaining rows or logging a spurious failure warning.
- **Regression test:** Add unit tests in `apps/api/test/refund-worker.test.ts` proving:
  - When `processPendingOnce()` is mid-batch (e.g., 3 pending rows) and blocked on row 1's `provider.refundPayment({ signal })`, calling `worker.stop()` aborts `signal`, immediately terminates the batch without starting rows 2–3, and resolves `stop()` promptly.
  - `HttpRefundProviderClient.refundPayment()` aborts promptly when the caller's `signal` aborts.

### 3. [Minor] Abort in-flight async fetches in `WebhookDispatcher.close()`
- **Problem:** `WebhookDispatcher.close()` cancels pending `setTimeout` timers, but any already-dispatched async `fetchFn` waits up to `AbortSignal.timeout(10_000)` before resolving.
- **Fix:**
  - In `apps/payments-mock/src/dispatcher.ts`:
    - Add `private readonly closeController = new AbortController()`.
    - In `close()`, set `this.closed = true`, call `this.closeController.abort()`, cancel `activeTimers`, and await `Promise.allSettled([...this.inFlightAsync])`.
    - In `deliverStep()`, pass `signal: AbortSignal.any([this.closeController.signal, AbortSignal.timeout(10_000)])` to `this.fetchFn(...)`. If `this.closed` is true when `fetchFn` rejects/aborts, return `null` without recording a spurious error delivery in `store`.
- **Regression test:** Add a test in `apps/payments-mock/test/simulate.test.ts` proving that when an async webhook is actively in-flight inside a hung `fetchFn` (respecting `init.signal`), calling `app.close()` aborts `init.signal`, resolves promptly (well under 1 s), and does not record a bogus delivery.

### 4. [Minor] Start background workers after `app.listen(...)`
- **Problem:** In `apps/api/src/main.ts`, `workers?.sweeper.start()` and `workers?.refundWorker.start()` run before `await app.listen(...)`, so workers can fire a tick if port binding fails (`EADDRINUSE`).
- **Fix:**
  - In `apps/api/src/main.ts`, move `workers?.sweeper.start(); workers?.refundWorker.start();` to run immediately *after* `await app.listen({ host: '0.0.0.0', port: config.PORT });`.
  - Keep `bootstrapApp()` unchanged (still does not auto-start workers).

### 5. [Minor] Preserve `.vscode/launch.json` in `.gitignore`
- **Problem:** `.gitignore` ignores all of `.vscode/` without negating `.vscode/launch.json` (a tracked deliverable documented in `AGENTS.md`).
- **Fix:**
  - In `.gitignore`, replace `.vscode/` with:
    ```gitignore
    .vscode/*
    !.vscode/launch.json
    ```

---

## Verification (run all of it, report actual output)

```bash
pnpm typecheck
pnpm format:check
pnpm build
pnpm --filter @dropvault/payments-mock test
set -a && source .env && set +a && pnpm test
git check-ignore -v .vscode/launch.json || true   # must NOT be ignored (empty output, exit 1)
git check-ignore -v .vscode/settings.json         # MUST be ignored
git status --porcelain
```

**Acceptance criteria:**
- Every command above passes with zero skipped tests.
- `git check-ignore -v .vscode/launch.json` reports nothing (not ignored), while `.vscode/settings.json` is ignored.
- Preserve existing entries in `AI_LOG.md` and append this prompt verbatim at the end.

---

## Commits (in this order, conventional messages, no squash, no push)

1. `fix(api): serve admin stock and reconcile from a single snapshot and start workers after listen`
2. `fix(api): abort in-flight refund HTTP calls and exit loop early on worker stop`
3. `fix(payments-mock): abort in-flight async webhook fetches on dispatcher close`
4. `chore: keep .vscode/launch.json unignored in .gitignore`
5. `docs: append pre-step-6 hardening prompt to AI_LOG.md`

---

## Final report format

1. **Files modified**, grouped by fix #1–#5.
2. **Commands run**, each with pass/fail and observed output.
3. **Deviations**, if any, with reason.

When you finish implementation, validate it with using `/test-audit` 
````


## Conversation: DropVault Step 6 Proof Tests, Reporter, scripts/verify.sh And Verify Skills

### Prompt 1
````
/goal 
# Prompt — DropVault Step 6: Proof Tests, Reporter, `scripts/verify.sh` & Verify Skills

> Copy everything below the line into the coding agent as one prompt. It is self-contained: the agent does not need the planning conversation.

---

You are implementing **step 6 (proof tests, custom reporter, `scripts/verify.sh`, and verify skills)** of **DropVault** in `/Users/admin/Projects/DropVault`. Steps 1–5 + hardening (workspace, Docker stack, Postgres schema/seed, API core, inventory/checkout/sweeper/webhooks/refunds/orders/gifts/admin/test-controls, and `apps/payments-mock`) are already committed on `main` (`27c04d9`). Read `AGENTS.md` first and follow every rule in it.

Your job in this step is to prove the core DropVault engineering KPIs deterministically against the live `docker compose` stack before building the web UI in Steps 7–8:
1. Update `tests/proof/src/env.ts`, `tests/proof/vitest.config.ts`, `compose.yaml`, and `.prettierignore` to support `PROVIDER_API_KEY`, `PROOF_REPEAT`, `PROOF_REPORT_PATH`, `globalSetup` clock reset, and the custom proof reporter.
2. Build a typed black-box HTTP client (`tests/proof/src/client.ts`) and structured KPI report metadata helper (`tests/proof/src/report-meta.ts`) using Node 24's built-in `fetch` and `@dropvault/shared` zod DTOs.
3. Implement the four sequential black-box proof test files (`01` → `04`) alongside the existing `00-smoke.proof.ts`:
   - `tests/proof/01-no-oversell-pooled.proof.ts` (KPI 1: 500 parallel reserve-and-pay attempts on 50 pooled units)
   - `tests/proof/02-serial-and-limit.proof.ts` (KPI 2a: 50 parallel attempts on serial `#7`; KPI 2b: first-time player 20+20 parallel reserves against limit 2 + second player same-`Idempotency-Key` race)
   - `tests/proof/03-webhook-correctness.proof.ts` (KPI 3: 3× `payment.succeeded` including an exact parallel redelivery pair + late `payment.failed` + tampered-signature `401`)
   - `tests/proof/04-expiry.proof.ts` (KPI 4: unpaid reservation expires via controlled clock with zero real waiting, stock returns, another player reserves, late checkout rejected, clock always reset in `afterAll`)
4. Implement the custom Vitest reporter (`tests/proof/src/reporter.ts`) that writes `proof-report.json` and prints the compact pass/fail KPI table with stock numbers (`total/avail/res/sold`) and `clockOffsetMs(after)`.
5. Create `scripts/verify.sh` (executable) and the two verify skill files:
   - `.agents/skills/verify-dropvault/SKILL.md` (the primary skill)
   - `.claude/skills/verify-dropvault/SKILL.md` (reference-only pointer to `.agents/skills/verify-dropvault/SKILL.md`)
6. Update `AGENTS.md` to remove the `(added in step 6)` notes and include `./scripts/verify.sh` in Commands.
7. Rebuild the Docker image and run the full verification checklist (§9): `./scripts/verify.sh` twice in a row, `PROOF_REPEAT=5 ./scripts/verify.sh`, forced-failure clock-reset verification on Test #4, and `pnpm typecheck && pnpm test && pnpm format:check`.

No `apps/web` UI work (Steps 7–8) and no `DECISIONS.md` / full `README.md` rewrite (Step 9) in this step.

---

## 0. Ground rules for this task

- **Minimal, scoped diff.** Touch only `tests/proof/`, `scripts/verify.sh`, `.agents/skills/verify-dropvault/SKILL.md`, `.claude/skills/verify-dropvault/SKILL.md`, `compose.yaml` (one `PROOF_REPEAT` env line on `proof-tests`), `.prettierignore`, `AGENTS.md`, and `AI_LOG.md`. Do **not** modify `apps/api`, `apps/payments-mock`, `apps/web`, or `packages/shared` unless a proof test uncovers a real defect in the backend — and if it does, fix the real root cause cleanly in its own commit (never weaken a proof assertion!).
- **Black-box HTTP only.** Proof tests talk exclusively over HTTP to `API_URL` (`http://api:3000` in compose) and `PAYMENTS_URL` (`http://payments-mock:4000` in compose). Never import `pg` or touch Postgres directly from `tests/proof`.
- **Zero 5xx tolerance.** Every concurrency test must explicitly assert that **zero** responses have HTTP status `>= 500` (a `503 SERVER_BUSY` MUST fail the test).
- **Zero sleeps, zero DB resets.** Never use `setTimeout` / sleep loops to wait for expiry or webhooks. Use `POST /__test/clock/advance` (which runs `sweepNow()` synchronously) and `POST /simulate` with `mode: 'sync'`. Each test creates its own uniquely titled drop and ephemeral players (`POST /__test/players`), so the suite is re-runnable any number of times against a live database.
- **No extra dependencies.** Node 24's built-in `fetch`, `node:crypto`, `node:fs`, `node:path`, `@dropvault/shared`, `zod`, and `vitest` (`3.2.7`) are already installed in `tests/proof`. Do not add new packages or touch `pnpm-lock.yaml`.
- **Container filesystem permissions.** Look at `Dockerfile`: `USER node` runs with `WORKDIR /app`, where `/app` is owned by `root` and `/app/tests/proof` is owned by `node:node`. Because `command: ['pnpm', '--filter', '@dropvault/proof-tests', 'test']` sets `cwd = /app/tests/proof`, writing `proof-report.json` relative to `process.cwd()` (`/app/tests/proof/proof-report.json`) is writable as `USER node` — do **not** hardcode `/app/proof-report.json` (would `EACCES`).
- **Verify before claiming.** Read existing files in `tests/proof/`, `packages/shared/src/index.ts`, `apps/api/src/routes/`, and `apps/payments-mock/src/routes/api.ts` first, run every verification command in §9, and report actual observed outputs.
- **Stop when stuck.** If the same failure occurs twice, stop and report.
- **Real commit history.** Make small conventional commits as listed in §10. Do not squash, do not push.

---

## 1. Environment, Vitest Config & Global Setup

### 1.1 `tests/proof/src/env.ts`
Extend the existing `ProofEnvSchema` with strict `zod` validation (keep secret values out of error messages):
- `API_URL`: `z.string().url().default('http://localhost:8080')`
- `PAYMENTS_URL`: `z.string().url().default('http://localhost:4000')`
- `TEST_CONTROL_TOKEN`: `z.string().min(32)`
- `PROVIDER_API_KEY`: `z.string().min(32)`
- `PROOF_REPEAT`: `z.coerce.number().int().min(1).max(20).default(1)`
- `PROOF_REPORT_PATH`: `z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional())`
- `ADMIN_USERNAME`: `z.string().min(1).default('admin')`
- `ADMIN_PASSWORD`: `z.string().min(1).default('admin1234')` (matches seeded admin in `apps/api/src/db/seed.ts`)

### 1.2 `tests/proof/src/global-setup.ts`
Export `async function setup(): Promise<() => Promise<void>>`:
- Load env via `loadProofEnv()`.
- Call `POST ${env.API_URL}/__test/clock/reset` with header `x-test-token: env.TEST_CONTROL_TOKEN`. Assert `200` and `offsetMs === 0`. (Guarantees a clean clock at suite start even if an earlier run crashed mid-Test #4.)
- Return a teardown function that performs a best-effort `POST ${env.API_URL}/__test/clock/reset` safety net (logging to `stderr` if unreachable without masking test results).

### 1.3 `tests/proof/vitest.config.ts`
Update `tests/proof/vitest.config.ts`:
- Load root `.env` if `!process.env.TEST_CONTROL_TOKEN || !process.env.PROVIDER_API_KEY` (same `process.loadEnvFile` pattern already in the file).
- Import `ProofReporter` directly from `./src/reporter.js` and pass `reporters: ['default', new ProofReporter()]`! (Importing the reporter directly in `vitest.config.ts` ensures Vite bundles it cleanly in both host dev and the `NODE_ENV=production` Docker runtime image without needing Node to load a raw `.ts` file.)
- Keep `fileParallelism: false`, `include: ['**/*.proof.ts']`, and `FilenameSequencer` (deterministic `00` → `01` → `02` → `03` → `04` order).
- Add `globalSetup: ['./src/global-setup.ts']`.
- Scale `testTimeout` by `PROOF_REPEAT`: e.g. `const repeat = Math.max(1, Number(process.env.PROOF_REPEAT ?? 1) || 1);` → `testTimeout: 60_000 * repeat`, `hookTimeout: 30_000`.

### 1.4 `compose.yaml` & `.prettierignore`
- In `compose.yaml`, under `services.proof-tests.environment`, add:
  ```yaml
  PROOF_REPEAT: ${PROOF_REPEAT:-1}
  ```
- In `.prettierignore`, add `proof-report.json` so running proof tests on the host never breaks `pnpm format:check`. (`.gitignore` already ignores `proof-report.json`.)

---

## 2. Typed Black-Box HTTP Client (`tests/proof/src/client.ts`)

Build clean, cohesive black-box helpers over Node 24's built-in `fetch` and `@dropvault/shared` schemas. Strip trailing slashes from `API_URL` and `PAYMENTS_URL`.

Required types and helpers:
- `HttpResponse<T>`: `{ status: number; headers: Headers; body: T; rawText: string }`.
- `assertNo5xx(res: { status: number; rawText?: string }, context: string): void` — throws a descriptive error if `res.status >= 500`.
- `extractSessionCookie(res: Response): string` — extracts `dv_session=<value>` from `set-cookie` header (`res.headers.getSetCookie()` in Node 24).
- `createProofClients(env: ProofEnv)` returning `{ api, payments }`:
  - `api`:
    - `health(): Promise<HealthResponse>` — `GET /api/health`, asserts `200`, validates with `HealthResponse.parse`.
    - `getFirstGame(): Promise<GameDto>` — `GET /api/games`, asserts `200`, validates with `GamesResponse.parse`, asserts `games.length > 0`, returns `games[0]!`.
    - `loginAdmin(): Promise<AdminClient>` — `POST /api/auth/login` with `{ username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD }`, asserts `200`, validates `AuthResponse`, captures `dv_session=...` cookie, returns `AdminClient`.
    - `test`:
      - `clock(): Promise<TestClockResponse>` — `GET /__test/clock` with `x-test-token`.
      - `advanceClock(ms: number): Promise<TestClockAdvanceResponse>` — `POST /__test/clock/advance` with `{ ms }`.
      - `resetClock(): Promise<TestClockResponse>` — `POST /__test/clock/reset`.
      - `createPlayers(count: number, prefix?: string): Promise<PlayerClient[]>` — `POST /__test/players` with `{ count, prefix }`, validates `TestCreatePlayersResponse`, maps each `TestCreatedPlayerDto` to a `PlayerClient`.
      - `invariants(offerId: string): Promise<OfferInvariantsResponse>` — `GET /__test/invariants/:offerId`, validates `OfferInvariantsResponse`.
  - `AdminClient`:
    - `createDrop(input: CreateOfferRequest): Promise<OfferSummaryDto>` — `POST /api/admin/offers` with admin cookie, asserts `201`, validates `OfferSummaryDto`.
    - `stock(offerId: string): Promise<OfferStockResponse>` — `GET /api/admin/offers/:id/stock`, asserts `200`, validates `OfferStockResponse`.
    - `orders(query?: { offerId?: string; status?: OrderStatus; paymentStatus?: PayStatus; page?: number; pageSize?: number }): Promise<AdminOrdersResponse>` — `GET /api/admin/orders?...`, asserts `200`, validates `AdminOrdersResponse`.
  - `PlayerClient` (`id`, `username`, `displayName`, `cookie`):
    - `reserve(offerId: string, body: ReserveOfferRequest, options?: { idempotencyKey?: string }): Promise<ReserveAttemptResult>`
      - Sends `POST /api/offers/:id/reserve` with `cookie`, `content-type: application/json`, and `idempotency-key: options?.idempotencyKey ?? randomUUID()`.
      - Returns a discriminated result:
        - On `200` or `201`: `{ ok: true, status: 200 | 201, data: ReserveOrderResponse }`
        - Otherwise: `{ ok: false, status, error: ErrorBody | null, rawText }`
    - `checkout(orderId: string): Promise<CheckoutAttemptResult>`
      - Sends `POST /api/orders/:id/checkout` with `cookie`.
      - On `200` or `201`: `{ ok: true, status: 200 | 201, data: CheckoutResponse }`
      - Otherwise: `{ ok: false, status, error: ErrorBody | null, rawText }`
    - `getOffer(offerId: string): Promise<OfferDetailResponse>` — `GET /api/offers/:id` with `cookie`, asserts `200`.
    - `getOrder(orderId: string): Promise<OrderDetailResponse>` — `GET /api/orders/:id` with `cookie`, asserts `200`.
    - `myOrders(): Promise<MyOrdersResponse>` — `GET /api/orders` with `cookie`, asserts `200`.
  - `payments`:
    - `simulateSync(req: Omit<SimulatePaymentRequest, 'mode'>): Promise<SimulatePaymentSyncResponse>`
      - Sends `POST ${PAYMENTS_URL}/simulate` with `x-api-key: env.PROVIDER_API_KEY`, `content-type: application/json`, body `{ ...req, mode: 'sync' }`.
      - Asserts `200`, validates `SimulatePaymentSyncResponse.parse`.

Also export a small helper `liveDropWindow(nowMs: number)` returning `{ opensAt: new Date(nowMs - 1_000).toISOString(), endsAt: new Date(nowMs + 3_600_000).toISOString() }` and `makeRunTag()` returning a 6-hex-char run tag (`randomBytes(3).toString('hex')`).

---

## 3. Structured KPI Metadata (`tests/proof/src/report-meta.ts`)

Define the metadata contract passed from each proof test to the Vitest reporter via `ctx.task.meta`:

```ts
export interface ProofStockNumbers {
  total: number;
  available: number;
  reserved: number;
  sold: number;
}

export interface ProofKpiMeta {
  id: string; // '1' | '2a' | '2b' | '3' | '4'
  kpi: string;
  expected: string;
  actual: string;
  stock: ProofStockNumbers | null;
  detail: string;
}

declare module 'vitest' {
  interface TaskMeta {
    proof?: ProofKpiMeta;
  }
}
```

Provide a helper `setProofMeta(ctx: TestContext, meta: ProofKpiMeta): void` that assigns `ctx.task.meta.proof = meta`.

**Failure-path visibility:** In each proof test, initialize `ctx.task.meta.proof` early with `id`, `kpi`, `expected`, `stock: null`, `actual: 'incomplete'`, and update it whenever you fetch the drop's stock (and before final assertions). That way, if an assertion fails mid-test, the reporter STILL displays the row as `FAIL` together with the latest observed `total/avail/res/sold` stock numbers and the failing error message.

---

## 4. The Four Proof Tests (`01` → `04`)

Keep `tests/proof/00-smoke.proof.ts` intact (it runs first and has no `proof` KPI meta, so it stays out of the 5-row KPI table while still failing the run if health checks fail).

Every test below:
- Reads server time via `await api.test.clock()` and creates its drop with `liveDropWindow(clock.nowMs)` and a unique title containing `runTag` (and iteration index when `PROOF_REPEAT > 1`).
- Asserts **zero `5xx`** on every HTTP call.
- Verifies **both** `admin.stock(drop.id)` (`reconcile.ok === true`, `reconcile.diffs` empty) and `api.test.invariants(drop.id)` (`ok === true`, `diffs` empty).

### 4.1 `tests/proof/01-no-oversell-pooled.proof.ts` — KPI `1`: No oversell (pooled)
- Loop `iter` from `1` to `env.PROOF_REPEAT`:
  - Create pooled drop: `stockType: 'pooled'`, `totalStock: 50`, `perPlayerLimit: 1`, `priceCents: 1999`, `category: 'currency_pack'`.
  - Create 500 ephemeral players via `api.test.createPlayers(500, 'pooled')`.
  - Fire all 500 attempts concurrently via `Promise.all`:
    - Each player calls `player.reserve(drop.id, { quantity: 1 })`.
    - Immediately assert `res.status < 500`.
    - If `res.ok` (`201`): call `player.checkout(res.data.orderId)` (assert `status < 500`, `ok === true`, `status === 201`), then call `payments.simulateSync({ paymentId: checkout.data.paymentId, amountCents: checkout.data.amountCents, script: [{ type: 'payment.succeeded' }] })` (assert `deliveries.length === 1`, `deliveries[0].httpStatus === 200`, `deliveries[0].apiResult === 'applied'`).
  - Assertions:
    - `500` total attempts, `0` responses with `status >= 500`.
    - Exactly `50` reserve `201` winners and `450` reserve `409` responses with `error.code === 'SOLD_OUT'`.
    - All `50` winner `orderId`s are distinct; all `50` winner `buyerId`s are distinct.
    - `stock = await admin.stock(drop.id)`:
      - `total: 50, available: 0, reserved: 0, sold: 50, dropState: 'sold_out'`, `reconcile: { ok: true, diffs: [] }`.
    - `orders = await admin.orders({ offerId: drop.id, pageSize: 100 })`:
      - `orders.total === 50`, `orders.items.length === 50`.
      - Every order has `status === 'confirmed'`, `payment?.status === 'succeeded'`, and `receiptId` matching `/^rcpt_/`.
    - `inv = await api.test.invariants(drop.id)`:
      - `inv.ok === true`, `inv.diffs` is `[]`, `inv.recomputed.ordersConfirmed === 50`, `inv.recomputed.ordersReserved === 0`, `inv.recomputed.usagePurchased === 50`, `inv.recomputed.usageHeld === 0`, `inv.recomputed.limitViolations === 0`.
- Record `ProofKpiMeta`:
  - `id: '1'`, `kpi: 'No oversell (pooled)'`
  - `stock: { total: 50, available: 0, reserved: 0, sold: 50 }`
  - `detail`: `'500 attempts → 50 confirmed, 450 SOLD_OUT'` (append ` (${env.PROOF_REPEAT}×)` when `env.PROOF_REPEAT > 1`).

### 4.2 `tests/proof/02-serial-and-limit.proof.ts` — KPI `2a` (Same serial) & KPI `2b` (Per-player limit)

#### Test `2a`: Same serial
- Loop `iter` from `1` to `env.PROOF_REPEAT`:
  - Create numbered drop: `stockType: 'numbered'`, `totalStock: 10`, `perPlayerLimit: 1`, `priceCents: 2499`, `category: 'skin'`.
  - Create 50 ephemeral players (`api.test.createPlayers(50, 'serial')`).
  - Fire 50 parallel `player.reserve(drop.id, { serials: [7] })` via `Promise.all`.
  - Assertions:
    - Zero `5xx`.
    - Exactly `1` winner with `status === 201` and `data.serials` equal to `[7]`.
    - Exactly `49` losers with `status === 409` and `error.code === 'SERIAL_TAKEN'`.
  - Winner checks out (`201`) and simulates `payment.succeeded` (`mode: 'sync'`, `httpStatus: 200`, `apiResult: 'applied'`).
  - `stock = await admin.stock(drop.id)`:
    - `total: 10, available: 9, reserved: 0, sold: 1, dropState: 'live'`, `reconcile: { ok: true, diffs: [] }`.
  - `offerDetail = await winner.getOffer(drop.id)`:
    - Unit `serial === 7` has `state === 'sold'`; all other 9 serials (`1..6, 8..10`) have `state === 'available'`.
  - `orders = await admin.orders({ offerId: drop.id, pageSize: 20 })`:
    - `orders.total === 1`, `orders.items[0].status === 'confirmed'`, `orders.items[0].serials` equals `[7]`.
  - `inv = await api.test.invariants(drop.id)`:
    - `inv.ok === true`, `inv.diffs` is `[]`, `inv.recomputed.unitsTotal === 10`, `inv.recomputed.unitsSold === 1`, `inv.recomputed.unitsAvailable === 9`, `inv.recomputed.unitsReserved === 0`, `inv.recomputed.mismatchedUnitOrders === 0`.
- Record `ProofKpiMeta`:
  - `id: '2a'`, `kpi: 'Same serial'`, `stock: { total: 10, available: 9, reserved: 0, sold: 1 }`, `detail: '50 attempts on #7 → 1 winner'`.

#### Test `2b`: Per-player limit + Idempotency-Key
- Loop `iter` from `1` to `env.PROOF_REPEAT`:
  - Create pooled drop: `stockType: 'pooled'`, `totalStock: 100`, `perPlayerLimit: 2`, `priceCents: 999`, `category: 'bundle'`.
  - Create 2 ephemeral players `[player1, player2]` (`api.test.createPlayers(2, 'limit')`). Neither has any `player_offer_usage` row yet.
  - **Round 1 (`player1`, first-time concurrency race):** fire 20 parallel `player1.reserve(drop.id, { quantity: 1 })` with **20 distinct `Idempotency-Key`s**.
    - Assert zero `5xx`.
    - Assert exactly `2` × `201` and `18` × `409` with `error.code === 'LIMIT_EXCEEDED'`.
  - Confirm both winning orders in parallel (`checkout` → `simulateSync payment.succeeded`). Assert zero `5xx`, both `201` checkout, both `applied`.
  - **Round 2 (`player1`, already at limit 2):** fire 20 more parallel `player1.reserve(drop.id, { quantity: 1 })` with 20 distinct `Idempotency-Key`s.
    - Assert zero `5xx`.
    - Assert `0` × `201` and `20` × `409` with `error.code === 'LIMIT_EXCEEDED'`.
  - Assert `(await player1.getOffer(drop.id)).myUsage` equals `{ held: 0, purchased: 2, remainingLimit: 0 }`.
  - **Same-`Idempotency-Key` race (`player2`):**
    - Generate ONE UUID `sharedKey = randomUUID()`.
    - Fire 2 parallel `player2.reserve(drop.id, { quantity: 1 }, { idempotencyKey: sharedKey })`.
    - Assert zero `5xx`.
    - Assert both succeeded (`ok === true`), sorted statuses equal `[200, 201]`, both returned the **exact same `orderId`**, and `(await player2.getOffer(drop.id)).myUsage` equals `{ held: 1, purchased: 0, remainingLimit: 1 }`.
  - `stock = await admin.stock(drop.id)`:
    - `total: 100, available: 97, reserved: 1, sold: 2, dropState: 'live'`, `reconcile: { ok: true, diffs: [] }`. (2 sold by `player1`, 1 held by `player2`.)
  - `inv = await api.test.invariants(drop.id)`:
    - `inv.ok === true`, `inv.diffs` is `[]`, `inv.recomputed.ordersConfirmed === 2`, `inv.recomputed.ordersReserved === 1`, `inv.recomputed.usagePurchased === 2`, `inv.recomputed.usageHeld === 1`, `inv.recomputed.limitViolations === 0`.
- Record `ProofKpiMeta`:
  - `id: '2b'`, `kpi: 'Per-player limit'`, `stock: { total: 100, available: 97, reserved: 1, sold: 2 }`, `detail: '20+20 parallel, limit 2 → 2 sold; same-key → 1 held'`.

### 4.3 `tests/proof/03-webhook-correctness.proof.ts` — KPI `3`: Webhook correctness
- Loop `iter` from `1` to `env.PROOF_REPEAT`:
  - Create pooled drop: `stockType: 'pooled'`, `totalStock: 1`, `perPlayerLimit: 1`, `priceCents: 1499`, `category: 'battle_pass'`.
  - Create 1 ephemeral player `[player]`.
  - `player.reserve(drop.id, { quantity: 1 })` → assert `201`.
  - `player.checkout(orderId)` → assert `201`.
  - Generate `succeededEventId = 'evt_ok_' + randomUUID()`, `failedEventId = 'evt_fail_' + randomUUID()`, `tamperedEventId = 'evt_bad_' + randomUUID()`.
  - Call `payments.simulateSync` with `paymentId`, `amountCents`, and 5-step script:
    1. `{ type: 'payment.succeeded', eventId: succeededEventId, parallelGroup: 'dup-pair' }`
    2. `{ type: 'payment.succeeded', eventId: succeededEventId, parallelGroup: 'dup-pair' }`
    3. `{ type: 'payment.succeeded', eventId: succeededEventId }`
    4. `{ type: 'payment.failed', eventId: failedEventId }`
    5. `{ type: 'payment.succeeded', eventId: tamperedEventId, tamperSignature: true }`
  - Assertions:
    - `deliveries.length === 5`, zero `5xx` (`d.httpStatus !== null && d.httpStatus < 500` for every delivery).
    - Deliveries `[0, 1]` (parallel exact duplicate pair): both `httpStatus === 200`, and their sorted `apiResult` array equals `['applied', 'duplicate']`.
    - Delivery `2` (3rd `payment.succeeded`): `httpStatus === 200`, `apiResult === 'duplicate'`.
    - Delivery `3` (late `payment.failed`): `httpStatus === 200`, `apiResult === 'ignored_stale'`.
    - Delivery `4` (tampered signature): `httpStatus === 401`, `apiResult === 'UNAUTHORIZED'`, `tampered === true`.
    - `orders = await admin.orders({ offerId: drop.id, pageSize: 10 })`:
      - `orders.total === 1`, `orders.items.length === 1`.
      - `order.status === 'confirmed'`, `order.receiptId` matches `/^rcpt_/`, `order.payment?.status === 'succeeded'`.
      - `order.webhookEvents.map((e) => e.result)` equals `['applied', 'duplicate', 'duplicate', 'ignored_stale']` (length 4 — proves tampered webhook wrote nothing to `webhook_events`).
      - `order.webhookEvents.some((e) => e.providerEventId === tamperedEventId)` is `false`.
    - `stock = await admin.stock(drop.id)`:
      - `total: 1, available: 0, reserved: 0, sold: 1, dropState: 'sold_out'`, `reconcile: { ok: true, diffs: [] }`.
    - `inv = await api.test.invariants(drop.id)`:
      - `inv.ok === true`, `inv.diffs` is `[]`, `inv.recomputed.ordersConfirmed === 1`, `inv.recomputed.usagePurchased === 1`.
- Record `ProofKpiMeta`:
  - `id: '3'`, `kpi: 'Webhook correctness'`, `stock: { total: 1, available: 0, reserved: 0, sold: 1 }`, `detail: '3× succeeded + late failed → 1 confirmed; tampered → 401'`.

### 4.4 `tests/proof/04-expiry.proof.ts` — KPI `4`: Reservation expiry
- `afterAll` MUST always reset the clock and verify `clockOffsetMs === 0`:
  ```ts
  afterAll(async () => {
    await api.test.resetClock();
    const health = await api.health();
    expect(health.clockOffsetMs).toBe(0);
  });
  ```
- Test body:
  - Create pooled drop: `stockType: 'pooled'`, `totalStock: 3`, `perPlayerLimit: 3`, `priceCents: 1999`, `category: 'currency_pack'`.
  - Create 2 ephemeral players `[playerA, playerB]`.
  - `playerA` reserves `{ quantity: 3 }` → assert `201`. Compute `ttlMs = Date.parse(held.expiresAt) - Date.parse(held.createdAt)` and assert `ttlMs > 0`. (Self-discovering TTL from the response avoids drift if `RESERVATION_TTL_SECONDS` is customized.)
  - `playerB` reserves `{ quantity: 1 }` → assert `409` with `error.code === 'SOLD_OUT'`.
  - Assert `admin.stock(drop.id)` is `{ total: 3, available: 0, reserved: 3, sold: 0, dropState: 'sold_out' }`.
  - Advance fake clock synchronously: `const adv = await api.test.advanceClock(ttlMs + 1_000)`.
    - Assert `adv.offsetMs >= ttlMs + 1_000` and `adv.expiredCount >= 1`.
  - Assert `(await playerA.getOrder(held.orderId)).order.status === 'expired'`.
  - Assert `admin.stock(drop.id)` is `{ total: 3, available: 3, reserved: 0, sold: 0, dropState: 'live', reconcile: { ok: true, diffs: [] } }`.
  - `playerB` reserves `{ quantity: 1 }` → assert `201` (zero 5xx).
  - `playerA` attempts late checkout `playerA.checkout(held.orderId)` → assert `409` with `error.code === 'EXPIRED'`.
  - `finalStock = await admin.stock(drop.id)`:
    - Assert `{ total: 3, available: 2, reserved: 1, sold: 0, dropState: 'live', reconcile: { ok: true, diffs: [] } }`.
  - `inv = await api.test.invariants(drop.id)`:
    - Assert `inv.ok === true`, `inv.diffs` is `[]`, `inv.recomputed.ordersReserved === 1`, `inv.recomputed.usageHeld === 1`, `inv.recomputed.ordersConfirmed === 0`.
- Record `ProofKpiMeta`:
  - `id: '4'`, `kpi: 'Reservation expiry'`, `stock: { total: 3, available: 2, reserved: 1, sold: 0 }`, `detail: 'expired after TTL+1s (fake clock), re-reserved by B'`.

---

## 5. Custom Vitest Reporter (`tests/proof/src/reporter.ts`)

Implement `export class ProofReporter implements Reporter` (importing `Reporter`, `TestModule`, `TestRunEndReason` from `vitest/node`):
- Use Vitest 3's non-deprecated `async onTestRunEnd(testModules: ReadonlyArray<TestModule>, unhandledErrors: ReadonlyArray<SerializedError>, _reason: TestRunEndReason): Promise<void>`.
- Walk `testModules` → `mod.children.allTests()` and collect every `TestCase` whose `testCase.meta().proof` is defined.
- For each collected KPI test:
  - `result = testCase.result()`
  - `pass = result.state === 'passed'`
  - `error = result.state === 'failed' ? (result.errors?.[0]?.message ?? 'Test failed') : null`
- After all tests (including `04-expiry`'s `afterAll`) have completed, fetch `GET ${API_URL}/api/health` (catching network/parse errors gracefully) to read `clockOffsetMsAfter: number | null`.
- Determine `overallPass = unhandledErrors.length === 0 && rows.length > 0 && rows.every((r) => r.pass)` AND every non-KPI test module (e.g. `00-smoke`) also passed (`testModules.every((m) => m.ok())`).
- Write `proof-report.json` to `env.PROOF_REPORT_PATH ?? path.resolve(process.cwd(), 'proof-report.json')` with fields:
  `{ runId, finishedAt, passed, repeat, clockOffsetMsAfter, results: [{ id, kpi, test, pass, expected, actual, stock, detail, error }] }`.
- Print the compact aligned report table to `stdout` (format matching the plan):
  ```
  DropVault proof report  run=<6-hex>  clockOffsetMs(after)=0
  #   KPI                       Result  Stock total/avail/res/sold  Detail
  1   No oversell (pooled)      PASS    50 / 0 / 0 / 50             500 attempts → 50 confirmed, 450 SOLD_OUT
  2a  Same serial               PASS    10 / 9 / 0 / 1              50 attempts on #7 → 1 winner
  2b  Per-player limit          PASS    100 / 97 / 1 / 2            20+20 parallel, limit 2 → 2 sold; same-key → 1 held
  3   Webhook correctness       PASS    1 / 0 / 0 / 1               3× succeeded + late failed → 1 confirmed; tampered → 401
  4   Reservation expiry        PASS    3 / 2 / 1 / 0               expired after TTL+1s (fake clock), re-reserved by B
  ```
- If any row failed, print its `FAIL` status, stock numbers (or `n/a` if unavailable), and quote its failing error message clearly below the table.

---

## 6. `scripts/verify.sh`

Create executable `scripts/verify.sh` (`chmod +x scripts/verify.sh`):
- `#!/usr/bin/env bash` with `set -euo pipefail`.
- Resolve `REPO_ROOT` from `BASH_SOURCE[0]` and `cd "$REPO_ROOT"`.
- Check `docker` and `docker compose` are available.
- If `curl` is available, check `${API_HEALTH_URL:-http://localhost:8080/api/health}` (`curl -fsS --max-time 5 ... >/dev/null`). If it fails, print a clear message telling the user to start the stack first (`./scripts/bootstrap.sh && docker compose up --build`) and exit non-zero — do **not** start containers automatically.
- Run:
  ```bash
  docker compose --profile test run --rm --no-deps \
    -e PROOF_REPEAT="${PROOF_REPEAT:-1}" \
    proof-tests
  ```
  (Note: `--no-deps` prevents Compose from spinning up or touching the running stack; the container runs Vitest against `http://api:3000` and `http://payments-mock:4000` on the existing Compose network and prints the report table directly without needing host Node or `jq`.)
- Exit with the exact exit code from `docker compose ... run`.

---

## 7. Verify Skills & `AGENTS.md`

### 7.1 `.agents/skills/verify-dropvault/SKILL.md`
Create with exact frontmatter and concise instructions:
```md
---
name: verify-dropvault
description: Runs the four DropVault proof tests against the running stack and prints a pass/fail report with stock numbers. Use before committing inventory, payment, or expiry changes, and before submission.
---

1. Check the stack is up: `curl -fsS http://localhost:8080/api/health`. If it fails, tell the user to run
   `./scripts/bootstrap.sh && docker compose up --build` and stop. Do not start or change the stack yourself.
2. Run `./scripts/verify.sh`. It runs the `proof-tests` container against the running stack, sequentially
   (`00`→`04`). Test #4 resets the fake clock in its teardown.
3. Print the report table exactly as the script outputs it. On failure, quote the failing assertion and the
   stock numbers. Do not retry, and do not edit tests to make them pass.
4. Confirm `clockOffsetMs` is `0` in `http://localhost:8080/api/health` afterwards; report it if not.
```

### 7.2 `.claude/skills/verify-dropvault/SKILL.md`
Create reference-only pointer:
```md
---
name: verify-dropvault
description: Runs the four DropVault proof tests against the running stack and prints a pass/fail report with stock numbers.
---

The real instructions are in `.agents/skills/verify-dropvault/SKILL.md`. Read that file and follow it exactly.
```

### 7.3 `AGENTS.md`
Update `AGENTS.md` minimally:
- Under `## 3. Commands`, add `- Verify (proof tests + report): ./scripts/verify.sh` alongside the compose proof-tests command.
- Under `## 7. Testing Rules` and `## 11. Verify Skill`, remove `(added in step 6)` since both are now present.

---

## 8. `AI_LOG.md`

Append this prompt verbatim to `AI_LOG.md` in chronological order (matching the existing format).

---

## 9. Verification Checklist (run all and report actual outputs)

1. `pnpm typecheck` — must pass across all 5 workspace packages (`@dropvault/proof-tests` included).
2. `pnpm test` — all unit & integration tests pass.
3. `pnpm format:check` — all tracked files pass Prettier. (If an untracked `*.history.md` exists in the repo root, do not commit it; verify `prettier --check` on all tracked files or clean up only what belongs to your changes.)
4. Rebuild the single multi-stage image and ensure the stack is healthy:
   ```bash
   docker compose up -d --build
   curl -fsS http://localhost:8080/api/health
   ```
5. Run `./scripts/verify.sh` **twice in a row**:
   - Both runs exit `0`.
   - All 5 KPI rows (`1`, `2a`, `2b`, `3`, `4`) print `PASS` with exact expected stock numbers and `clockOffsetMs(after)=0`.
   - Confirm `curl -fsS http://localhost:8080/api/health` shows `"clockOffsetMs":0` after each run.
6. Flake check: run `PROOF_REPEAT=5 ./scripts/verify.sh`:
   - Exits `0`, zero 5xx, zero flakiness across 5 consecutive repeats of all concurrency proofs, `clockOffsetMs(after)=0`.
7. Forced-failure clock-reset test:
   - Temporarily force an assertion failure inside `tests/proof/04-expiry.proof.ts` right after `advanceClock(...)` (or run a single failing test run on host against `API_URL=http://localhost:8080` via `pnpm --filter @dropvault/proof-tests exec vitest run 04-expiry.proof.ts`), observe that Test #4 FAILS, and confirm `curl -fsS http://localhost:8080/api/health` STILL reports `"clockOffsetMs":0` because `afterAll` ran.
   - Revert the temporary break cleanly (`git checkout -- tests/proof/04-expiry.proof.ts`) and confirm `git status` is clean.
8. Check `bash -n scripts/verify.sh` and `ls -l scripts/verify.sh` (executable bit set).

---

## 10. Commit Plan (real commits, conventional messages, do not squash, do not push)

1. `test(proof): add typed HTTP client, global clock-reset setup, and custom KPI reporter`
2. `test(proof): implement the four deterministic black-box proof tests`
3. `chore(verify): add scripts/verify.sh, verify-dropvault skills, and update AGENTS.md`
4. `docs(ai-log): append step 6 prompt`

When you finish implementation, validate it with using test-audit 
````


## Conversation: DropVault Step 7 Player Web App

### Prompt 1
````
/goal 
# Prompt — DropVault Step 7: Player Web App & Custom Component Layer (`apps/web`)

> Copy everything below the line into the coding agent as one prompt. It is self-contained: the agent does not need the planning conversation.

---

You are implementing **step 7 (player web application, custom-themed component layer, and the two required custom extension components)** of **DropVault** in `/Users/admin/Projects/DropVault`. Steps 1–6 (workspace, Docker stack, Postgres schema/seed, API, `payments-mock`, all four proof tests, `scripts/verify.sh`, and verify skills) are already committed on `main` (`9b2f216`). Read `AGENTS.md` first and follow every rule in it.

Your job in this step is to replace the health-check placeholder in `apps/web` with the complete player-facing DropVault storefront:
1. Install React 19-compatible UI/data dependencies in `apps/web`: Mantine v8 (`@mantine/core`, `@mantine/hooks`), `@tanstack/react-query`, `@tanstack/react-query-devtools`, `react-router-dom`, `qrcode` (+ `@types/qrcode`), `lucide-react`, plus Vitest + Testing Library (`vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`) for component tests.
2. Build a **custom-themed Mantine component layer** (`apps/web/src/theme/` and `apps/web/src/components/ui/`) — do **not** ship Mantine's default theme or scatter raw Mantine imports across pages.
3. Build the **typed API client** (`apps/web/src/api/client.ts`) and **TanStack Query hooks** (`apps/web/src/api/queries.ts`) validating responses with `@dropvault/shared` zod schemas, surfacing `requestId` on every error, and following D6 caching rules (`staleTime` 5s catalog, 2s poll offer stock, 1s poll pending order, `no-store` mutations/auth, devtools in dev only).
4. Build the **two required custom extension components** (`apps/web/src/components/`):
   - **`DateTimeRangeFilter.tsx`**: ONE unified opening-time range control picking **from date + time** and **to date + time** together inside the same component panel (no separate time inputs next to a date picker).
   - **`SerialPicker.tsx`**: keyboard-accessible numbered-stock grid showing `available`, `reserved_by_others`, `reserved_by_me`, and `sold`, with roving `tabIndex`, arrow/Home/End/PageUp/PageDown navigation, and `Enter`/`Space` multi-select.
5. Implement all player pages & routes:
   - `/` — Drop catalog with search, combinable filters (multi-select game, multi-select category, price range, multi-select drop state, unified `DateTimeRangeFilter`), sort, pagination, URL query sync, and server-time-synced upcoming drop countdowns.
   - `/offers/:id` — Offer detail with 2s live stock polling, non-jumping stock meter, opening countdown (blocks reserving before open), pooled quantity selector or numbered `SerialPicker` + **"Any available"** toggle, optional **gift recipient** (`recipientUsername`), and idempotent Reserve (`Idempotency-Key` UUID per attempt, button disabled while pending).
   - `/orders/:id` — Reservation countdown (non-extendable), **"Proceed to payment"** checkout redirect to `payments-mock` `/pay`, 1s webhook confirmation polling (works visibly with mock provider's `"slow"` mode), confirmed receipt + SVG QR code (hidden from gift buyers), and late-refund / expired / failed states.
   - `/orders` — My purchases (`buyer` OR confirmed `recipient`): `"Gift to X"` / `"Gift from Y"` labels, buyer gift claim state (`sent / opened / link_expired`, no receipt QR), recipient receipt + QR code, and late-refund banner.
   - `/gift/:token` — Login-protected gift claim (`/login?next=/gift/:token`), explicit **"Open gift" button** (TanStack mutation, never a `useEffect`), `409 ALREADY_CLAIMED` with link to My purchases, generic `404` invalid/expired state, and `Referrer-Policy: no-referrer` (both `<meta>` and HTTP header on `/gift/*` from `apps/api`).
   - `/login` — Sign-in form with safe relative `?next=` redirect validation and a Demo Accounts reference panel (`player1..player5` / `player1234`, `admin` / `admin1234`).
   - `/admin/*` — Role-guarded placeholder stub (blocks non-admins) ready for Step 8 back office.
6. Add focused Vitest + Testing Library tests in `apps/web/test/` proving `SerialPicker` keyboard navigation & selection, `DateTimeRangeFilter` unified date+time selection & validation, `GiftClaimPage` explicit-button claim (StrictMode safe, `409` vs `404`), and `ApiClient` error/`requestId` parsing.
7. Rebuild the Docker image (`docker compose up -d --build`) and run the full verification checklist (§9) including `./scripts/verify.sh`.

No back-office CRUD/live-stock/orders pages (Step 8) and no `DECISIONS.md` / full `README.md` rewrite (Step 9) in this step.

---

## 0. Ground rules for this task

- **Minimal, scoped diff.** Touch `apps/web/`, `pnpm-lock.yaml`, `apps/api/src/http/server.ts` (3 lines only: set `Referrer-Policy: no-referrer` header in `spaFallback` when `req.url.startsWith('/gift/')` + 1 unit test in `apps/api/test/`), and `AI_LOG.md`. Do not modify inventory/payment backend logic, DB schema, or proof tests.
- **Exact backend contract parity.** Read `packages/shared/src/index.ts`, `apps/api/src/routes/catalog.ts`, `apps/api/src/routes/inventory.ts`, `apps/api/src/routes/orders.ts`, and `apps/api/src/routes/auth.ts` before writing frontend code. Key contracts already verified in the backend:
  - `GET /api/offers` `game` query param filters by **`game.slug`** (NOT `game.id` UUID). Multi-select params (`game`, `category`, `state`) accept comma-separated values or repeated params.
  - `POST /api/offers/:id/reserve` requires header `Idempotency-Key` (UUID v4) and body `{ quantity }` OR `{ serials }`, plus optional `recipientUsername` (omit when not gifting; never send empty string or both `recipientId` and `recipientUsername`).
  - `POST /api/orders/:id/checkout` takes no required body and returns `{ paymentId, orderId, amountCents, status, payUrl, expiresAt, serverTime }`; `payments-mock` redirects back to `${PUBLIC_APP_URL}/orders/${orderId}`.
  - `GET /api/orders` returns orders where viewer is buyer OR confirmed recipient, already viewer-shaped (`viewerRole`, `counterparty`, `receiptId`, `giftClaimStatus`, `refundedLate`). Never fabricate or reveal a receipt for a gift buyer.
  - `GET /api/receipts/:id` returns `ReceiptDto` (`receiptId`, `qrPayload`, `serials`, `recipient`, `isGift`, `giftedBy`).
  - `POST /api/gifts/claim` takes `{ token }` and returns `200 ClaimGiftResponse`, `409 ALREADY_CLAIMED`, or `404 GIFT_LINK_INVALID`.
- **Security & invariants:**
  - Never confirm a purchase from URL query params or client state — always read order status from `GET /api/orders/:id`.
  - Validate `?next=` strictly on `/login`: allow only relative paths matching `next.startsWith('/') && !next.startsWith('//') && !next.includes('\\')`; default to `/`.
  - Set `<meta name="referrer" content="no-referrer" />` in `apps/web/index.html` AND set `Referrer-Policy: no-referrer` in `apps/api/src/http/server.ts` `spaFallback` when `req.url.startsWith('/gift/')`.
  - Never use `dangerouslySetInnerHTML`.
- **Docker build check:** Remember `Dockerfile` uses `pnpm install --frozen-lockfile` and copies `apps/web/dist` to `/app/public`. Any packages added to `apps/web/package.json` MUST be installed via `pnpm install` so `pnpm-lock.yaml` stays in sync, and `apps/web/package.json` `"test"` script MUST pass when root `pnpm test` runs.
- **Verify before claiming.** Run every command in §9 and report actual outputs.
- **Stop when stuck.** If the same failure occurs twice, stop and report.
- **Real commit history.** Make small conventional commits as listed in §10. Do not squash, do not push.

---

## 1. Dependencies & Package Setup (`apps/web`)

1. Add dependencies to `apps/web/package.json` (React 19 compatible versions):
   - `dependencies`:
     - `@dropvault/shared`: `workspace:*`
     - `@mantine/core`: `^8.0.0`
     - `@mantine/hooks`: `^8.0.0`
     - `@tanstack/react-query`: `^5.66.0`
     - `lucide-react`: `^0.475.0`
     - `qrcode`: `^1.5.4`
     - `react`: `^19.0.0`
     - `react-dom`: `^19.0.0`
     - `react-router-dom`: `^7.2.0`
   - `devDependencies`:
     - `@tanstack/react-query-devtools`: `^5.66.0`
     - `@testing-library/jest-dom`: `^6.6.3`
     - `@testing-library/react`: `^16.2.0`
     - `@testing-library/user-event`: `^14.6.1`
     - `@types/qrcode`: `^1.5.5`
     - `jsdom`: `^26.0.0`
     - `vitest`: `^3.0.8`
2. Add `"test": "vitest run"` to `apps/web/package.json` scripts (keeping `dev`, `build`, `typecheck`).
3. Create `apps/web/vitest.config.ts` (using `jsdom` environment, `@dropvault/source` condition, and setup file `apps/web/test/setup.ts` registering `@testing-library/jest-dom/vitest` and a `window.matchMedia` / `ResizeObserver` shim for Mantine).
4. Update `apps/web/tsconfig.json` `include` to `["src", "test", "vite.config.ts", "vitest.config.ts"]`.
5. Update `apps/web/index.html`:
   - Add `<meta name="referrer" content="no-referrer" />`.
   - Set `<title>DropVault — Limited In-Game Drops</title>`.
   - Set dark background color on `html`/`body` in `apps/web/src/theme/global.css` to prevent white flash on load.
6. Run `pnpm install` so `pnpm-lock.yaml` is cleanly updated.

---

## 2. Custom Mantine Theme & Component Layer

Do **not** ship Mantine's default blue/white look. Build a cohesive **DropVault "Obsidian Vault"** design system:

### 2.1 Theme (`apps/web/src/theme/theme.ts` & `apps/web/src/theme/global.css`)
- Custom color palettes (10-shade arrays) created with Mantine `createTheme`:
  - `vault` (deep obsidian/slate surfaces: `#090d16` background, `#111827` surface, `#1a2335` elevated, `#28354d` borders)
  - `gold` (primary brand accent: `#f59e0b` / `#fbbf24` electric vault gold for primary actions & selected serials)
  - `cyan` (secondary live-signal accent: `#06b6d4` / `#22d3ee` for live badges, active holds, countdown accents)
- Force dark color scheme (`defaultColorScheme="dark"`, `forceColorScheme="dark"` on `MantineProvider`).
- Custom typography: clean geometric sans (`'Inter', 'SF Pro Display', system-ui, sans-serif`) for headings/body + crisp monospace (`'JetBrains Mono', 'SF Mono', ui-monospace, monospace`) for prices, countdowns, serials (`#007`), receipt IDs, and `requestId`s. Apply `font-variant-numeric: tabular-nums` utility class `.dv-tabular` to all counters, prices, and countdowns so numbers never jitter when polling updates.
- Sharp intentional radii (`radius.sm = 4px`, `radius.md = 8px`, `radius.lg = 12px`), custom focus ring (`outline: 2px solid #fbbf24; outline-offset: 2px`), and Mantine `components` overrides (`Button`, `Card`, `TextInput`, `Select`, `MultiSelect`, `Modal`, `Badge`) so no unstyled default Mantine widget leaks through.

### 2.2 Component Layer (`apps/web/src/components/ui/`)
Pages import from `src/components/ui/` (and `src/components/`), keeping direct Mantine imports confined to the component layer and layout primitives:
- `DvButton.tsx` — primary (`gold`), secondary (`outline`), ghost, danger variants; supports `loading` / `disabled`.
- `DvCard.tsx` — vault surface card with subtle metallic border and optional interactive hover state.
- `DvBadge.tsx` — semantic badges for drop states (`upcoming`, `live`, `sold_out`, `ended`), order states (`reserved`, `confirmed`, `expired`, `payment_failed`), payment/refund states (`refundedLate`), gift roles (`Gift to ...`, `Gift from ...`), and gift claim states (`sent`, `opened`, `link_expired`).
- `DvAlert.tsx` — error/warning/info/success callout that accepts an optional `error?: unknown` (extracting `message`, `code`, and `requestId` from `ApiError` and rendering `Request ID: <uuid>` in monospace!).
- `DvStockMeter.tsx` — segmented horizontal bar + tabular readout (`Available`, `Reserved`, `Sold` out of `Total`) that updates smoothly on 2s polls without layout shift.
- `DvCountdown.tsx` — server-time-synced live countdown (`targetIso`, `serverTimeIso`, `prefix?`, `onElapsed?`). Computes `offsetMs = Date.parse(serverTimeIso) - Date.now()`, ticks every 500ms, displays `DDd HH:MM:SS` or `MM:SS` in `.dv-tabular`, and invokes `onElapsed` once when remaining time crosses `<= 0`.
- `DvQrCode.tsx` — renders an accessible, crisp pure `<svg>` QR code directly from `QRCode.create(value, { errorCorrectionLevel: 'M' })` (zero external network requests, zero `dangerouslySetInnerHTML`, white quiet zone around dark modules so real phones can scan it cleanly), with `role="img"` and `aria-label`.
- `DvFormat.ts` — `formatPrice(cents)`, `formatCategory(cat)`, `formatDateTime(iso)`, `formatSerials(serials)` (`#7`, `#1, #2, #3`).
- `AppShellLayout.tsx` — sticky header with DropVault wordmark, nav links (**Drops** `/`, **My Purchases** `/orders`, and **Back Office** `/admin` shown ONLY when `user?.role === 'admin'`), and user session indicator (displayName + role badge + Sign out button, or Sign in button).

---

## 3. Typed API Client & TanStack Query (`apps/web/src/api/`)

### 3.1 `apps/web/src/api/client.ts`
- Define `export class ApiError extends Error` with `readonly status: number`, `readonly code: ErrorCode | 'NETWORK_ERROR' | 'UNEXPECTED_ERROR'`, `readonly requestId: string | null`.
- Generic `request<T>(path, options, schema)` helper:
  - Uses `credentials: 'same-origin'`, sets `Accept: application/json`, sets `Content-Type: application/json` when body is provided.
  - Extracts `x-request-id` header as fallback if response isn't valid `ErrorBody`.
  - On non-2xx: parses `ErrorBody.safeParse(json)` and throws `new ApiError(res.status, parsed.code, parsed.message, parsed.requestId)`.
  - On `204`: returns `undefined as T`.
  - On 2xx: validates JSON with the `@dropvault/shared` zod schema!
- Typed methods covering all player endpoints:
  - `getHealth()` → `HealthResponse`
  - `getMe()` → returns `AuthUser | null` (treats `401` as `null` rather than error)
  - `login(body: LoginRequest)` → `AuthResponse`
  - `logout()` → `void`
  - `getGames()` → `GamesResponse`
  - `getOffers(params: Partial<CatalogQuery>)` → serializes non-empty params cleanly (`game`, `category`, `state` joined by `,`), returns `CatalogResponse`
  - `getOffer(id: string)` → `OfferDetailResponse`
  - `reserveOffer(offerId: string, body: ReserveOfferRequest, idempotencyKey: string)` → sends `Idempotency-Key` header, returns `ReserveOrderResponse`
  - `checkoutOrder(orderId: string)` → `CheckoutResponse`
  - `getOrders()` → `MyOrdersResponse`
  - `getOrder(orderId: string)` → `OrderDetailResponse`
  - `getReceipt(receiptId: string)` → `ReceiptDto`
  - `claimGift(token: string)` → `ClaimGiftResponse`

### 3.2 `apps/web/src/api/queries.ts`
- Query keys factory (`queryKeys.me`, `queryKeys.games`, `queryKeys.offers(filters)`, `queryKeys.offer(id)`, `queryKeys.orders`, `queryKeys.order(id)`, `queryKeys.receipt(id)`).
- D6 caching settings:
  - `useGamesQuery`: `staleTime: 5 * 60_000`.
  - `useOffersQuery(filters)`: `staleTime: 5_000`, `placeholderData: keepPreviousData`.
  - `useOfferQuery(id)`: `staleTime: 0`, `refetchInterval: 2_000` (live stock poll!).
  - `useOrderQuery(id)`: `staleTime: 0`, dynamic `refetchInterval: (query) => { const o = query.state.data?.order; if (!o) return false; return o.status === 'reserved' || o.paymentStatus === 'pending' || o.paymentStatus === 'refund_pending' ? 1_000 : false; }`.
  - `useMeQuery`: `staleTime: 0`, `retry: false`.
  - `useOrdersQuery`, `useReceiptQuery`: `staleTime: 0`.
  - `useLoginMutation`, `useLogoutMutation`: clear/invalidate query cache on success so no player data leaks across sessions.
  - `useReserveMutation`, `useCheckoutMutation`, `useClaimGiftMutation`: invalidate relevant `offer`, `offers`, and `orders` queries on success.
- Mount `<ReactQueryDevtools initialIsOpen={false} />` in `App.tsx` ONLY when `import.meta.env.DEV` is true.

---

## 4. The Two Required Custom Extension Components

### 4.1 `apps/web/src/components/DateTimeRangeFilter.tsx`
Must satisfy Task 2.1 & 2.7 strictly: **one control picking from date + time to date + time inside the same component — NO separate time inputs next to a date picker.**

- Props:
  ```ts
  export interface DateTimeRangeValue {
    from?: string; // ISO-8601 UTC string (for CatalogQuery.opensFrom)
    to?: string;   // ISO-8601 UTC string (for CatalogQuery.opensTo)
  }

  export interface DateTimeRangeFilterProps {
    value: DateTimeRangeValue;
    onChange: (next: DateTimeRangeValue) => void;
    label?: string;
  }
  ```
- **Single trigger button** on the filter bar (`aria-haspopup="dialog"`, `aria-expanded`): displays formatted range (e.g. `Dec 10, 14:00 → Dec 11, 18:30`) or `"Any opening time"`, plus an inline clear button (`aria-label="Clear opening time filter"`) when active.
- **Unified Popover panel** (`role="dialog"`, `aria-label="Opening time range"`, closes on `Escape` or outside click):
  1. **Endpoint switcher** at top of panel: two clickable summary pills — **From** (`date + HH:MM`) and **To** (`date + HH:MM`) — showing which endpoint is currently being edited.
  2. **Integrated calendar + time picker side-by-side inside the same panel:**
     - **Calendar grid** (Sun–Sat, prev/next month buttons, day cells highlighting start, end, and in-range days). Clicking a day sets the active endpoint's date (and when editing **From** with no **To** set yet, seamlessly advances focus to **To**).
     - **Integrated time picker** right inside the same panel for the active endpoint (From or To): clickable Hour (`00`–`23`) and Minute (`00`, `15`, `30`, `45`, plus `+1m`/`-1m` fine stepper or direct select buttons) that update the active endpoint's time immediately in-place.
  3. **Quick presets** inside the panel: `Next 15m`, `Next 1h`, `Next 24h`, `Next 7d` (computed from current time, filling both From and To).
  4. **Validation & footer:** if both From and To are set and `from > to`, show inline validation error (`End time must be after start time`) and disable `Apply`. Footer has `Clear` and `Apply` buttons.
- All local dates/times are presented in the user's local timezone and serialized as valid ISO-8601 strings (`date.toISOString()`) for the API.

### 4.2 `apps/web/src/components/SerialPicker.tsx`
Must satisfy Task 2.2 & 2.7 strictly: **numbered stock grid showing `available`, `reserved_by_others`, `reserved_by_me`, and `sold`, usable with the keyboard.**

- Props:
  ```ts
  export interface SerialPickerProps {
    units: OfferUnitDto[];
    selectedSerials: number[];
    maxSelectable: number;
    disabled?: boolean;
    onChange: (nextSerials: number[]) => void;
  }
  ```
- **Visual legend** showing all 4 states with both distinct color AND symbol/label (accessible, not color-only):
  - `Available` (selectable)
  - `Selected` (highlighted gold + check)
  - `Reserved (others)` (amber muted + lock dot, disabled)
  - `Reserved (yours)` (cyan outline + user dot, disabled)
  - `Sold` (dark muted + strikethrough, disabled)
- **Keyboard navigation (roving `tabIndex`):**
  - Container has `role="grid"` and `aria-label="Numbered serial picker"` with `aria-multiselectable="true"`.
  - Fixed logical column count (`const COLS = 10` on desktop, responsive CSS grid keeping keyboard math synced with rendered columns — e.g. `10` columns via `grid-template-columns: repeat(10, minmax(0, 1fr))` inside a horizontally scrollable container on narrow mobile screens so `ArrowUp`/`ArrowDown` ALWAYS moves visually one row up/down!).
  - Every cell button has `tabIndex={index === focusedIndex ? 0 : -1}`, `aria-label="Serial #7, available"` (or `, selected` / `, reserved by others` / `, reserved by you` / `, sold`), and `aria-disabled={unit.state !== 'available' || disabled}`. Notice: disabled/sold cells remain **focusable via arrow keys** (using `aria-disabled="true"` rather than HTML `disabled`) so keyboard navigation never gets trapped or skips around the grid!
  - Keys handled on grid:
    - `ArrowRight` / `ArrowLeft`: `±1` (clamped)
    - `ArrowDown` / `ArrowUp`: `±COLS` (clamped)
    - `Home` / `End`: first / last unit
    - `PageDown` / `PageUp`: `±(COLS * 5)` (50 units — fast navigation across 300-serial drops!)
    - `Enter` / `Space`: if `unit.state === 'available'` and `!disabled`, toggle serial in `selectedSerials` (respecting `maxSelectable`: if already at `maxSelectable` and `maxSelectable === 1`, replace selection smoothly; if `maxSelectable > 1` and full, show polite status hint `"Limit of N serials reached"`).
  - Moves DOM focus to the active cell button and calls `el.scrollIntoView({ block: 'nearest' })` when arrow keys navigate.
  - Scrollable viewport (`max-height: 360px`) handles 300+ serial drops cleanly without burying the Reserve button.
  - Live summary bar below the grid (`aria-live="polite"`) displaying selected serials (`#7, #12 — 2 / 2 selected`) and a `Clear` button.

---

## 5. Player Pages & Routes (`apps/web/src/pages/` & `App.tsx`)

Wire React Router (`BrowserRouter`) inside `AppShellLayout`:

### 5.1 `/` — `CatalogPage.tsx`
- Reads and writes filter state in URL search params (`q`, `game`, `category`, `state`, `minPrice`, `maxPrice`, `opensFrom`, `opensTo`, `sort`, `page`). Reset `page` to `1` whenever any filter changes.
- Debounces text search `q` (~250ms) so typing feels instant without spamming `/api/offers`.
- Filter bar (combinable, all working together):
  - Text search input (`Search drops or games...`)
  - Game multi-select (populated from `GET /api/games`; options use `label: game.name`, `value: game.slug`!)
  - Category multi-select (`Currency Pack`, `Skin`, `Bundle`, `Battle Pass`)
  - Drop State multi-select (`Upcoming`, `Live`, `Sold Out`, `Ended`)
  - Price range (`Min $` / `Max $` inputs converted cleanly to `minPriceCents` / `maxPriceCents`, showing inline error if `min > max`)
  - Opening time: **`<DateTimeRangeFilter />`** (one single control!)
  - Sort dropdown (`Opens soonest`, `Opens latest`, `Price: low to high`, `Price: high to low`) + `Reset filters` button showing active filter count.
- Results header: total matches (`Showing 1–24 of 150 drops`) + loading indicator.
- Offer card grid: each card links to `/offers/:id` and shows:
  - Game name + category badge + stock type pill (`Pooled` or `Numbered`)
  - Drop state badge (`upcoming`, `live`, `sold_out`, `ended`)
  - Title + formatted price
  - If `upcoming`: live `<DvCountdown>` synced to `catalog.serverTime` (`Opens in 04:52`), triggering catalog invalidation when elapsed!
  - Compact `<DvStockMeter>` (`available / total`).
- Pagination controls at bottom.
- Empty state ("No drops match these filters" + Reset button) and error state (`<DvAlert>` with `requestId`).

### 5.2 `/offers/:id` — `OfferDetailPage.tsx`
- Polls `useOfferQuery(id)` every **2s**.
- Header: breadcrumb back to `/`, game + category + stock type + drop state badge, title, description, price per unit, per-player limit, opening/ending timestamps.
- Live `<DvStockMeter>` (`available`, `reserved`, `sold` of `total`).
- If `dropState === 'upcoming'`: prominent countdown panel (`Opens in ...`, invalidates `['offer', id]` when elapsed) and disabled reserve controls stating *"Drops cannot be reserved before they open."*
- If `dropState === 'ended'`: clear ended banner, reserve disabled.
- If `dropState === 'sold_out'`: clear banner *"Currently sold out — units may return if active reservations expire"* (since 2s polling will flip it back to `live` automatically if a hold expires!).
- **Purchase / Reserve Panel** (when `live`):
  - Shows player's usage bar if logged in: `Your limit: X held, Y purchased, Z remaining (max L per player)`.
  - If logged out: clear CTA button `"Sign in to reserve"` linking to `/login?next=/offers/${id}`.
  - **Pooled stock:** quantity stepper (`1 .. maxAllowed`), total price readout (`quantity * priceCents`), note that multi-unit reservations are all-or-nothing.
  - **Numbered stock:** mode segmented control:
    - **"Pick serial(s)"**: renders `<SerialPicker />` with `units`, `selectedSerials`, `maxSelectable` (if gifting, allow up to `offer.perPlayerLimit` since recipient limit applies; if buying for self, `Math.min(offer.perPlayerLimit, myUsage.remainingLimit)`).
    - **"Any available"**: quantity stepper (`1 .. maxAllowed`), sends `{ quantity }` without `serials`.
  - **Gift option:** checkbox `"Buy as a gift for another player"` → reveals `Recipient username` input (e.g. `player2`, helper text: *"Counts toward the recipient's purchase limit, not yours. A one-time claim link is issued after payment confirmation."*).
  - **Idempotent Reserve button:**
    - Maintains a `ref` / state `attemptKey` UUID (`crypto.randomUUID()`). Generated once per reserve intent, **reused** if the user retries the exact same failed/busy request, and regenerated whenever selection/quantity/recipient changes or a new reservation succeeds.
    - Button is **disabled while `reserveMutation.isPending`** (prevents double-click holds — F10).
    - On success (`201`/`200`): navigate straight to `/orders/${res.orderId}`.
    - On error (`SOLD_OUT`, `SERIAL_TAKEN`, `LIMIT_EXCEEDED`, `NOT_LIVE`, `VALIDATION_FAILED`, `SERVER_BUSY`): display `<DvAlert>` with clear message + `requestId`, and refetch offer stock immediately so taken serials update right away.

### 5.3 `/orders/:id` — `OrderDetailPage.tsx`
- Requires auth (if `me` is null after loading, redirect to `/login?next=/orders/${id}`).
- Polls `useOrderQuery(id)` every **1s** while `status === 'reserved' || paymentStatus === 'pending' || paymentStatus === 'refund_pending'`.
- Displays order header (offer title link, game, quantity or `#serials`, total amount, role badge: `Self` / `Gift to @user` / `Gift from @user`, order status badge).
- **State-specific panels:**
  - **`reserved`:**
    - Live `<DvCountdown targetIso={order.expiresAt} serverTimeIso={data.serverTime} />` showing time remaining (with note *"Reservations cannot be extended; unpaid units return to stock when the timer ends."*).
    - If `paymentStatus === 'pending'`: info banner *"Payment submitted — waiting for signed payment webhook confirmation…"* (this makes `"slow"` mode on `payments-mock` visibly wait for the webhook!).
    - **"Proceed to payment"** button (calls `POST /api/orders/:id/checkout`, disabled while pending, then `window.location.assign(res.payUrl)`).
  - **`confirmed`:**
    - If `viewerRole === 'self' || viewerRole === 'recipient'` AND `order.receiptId`:
      - Fetches `useReceiptQuery(order.receiptId)` and renders the **Receipt Card**: unguessable `receiptId` (with copy button), `<DvQrCode value={receipt.qrPayload} />`, recipient name, confirmed timestamp, serials/quantity, and `"Gifted by ..."` when `isGift`.
    - If `viewerRole === 'buyer'` (gift sent by current user):
      - Renders **Gift Delivery Status Card**: recipient info (`Gift to <displayName> (@username)`), claim status badge (`Link sent` / `Opened` + `giftClaimedAt` / `Link expired`), note explaining where the mock claim link is logged (`docker compose logs api | grep gift.link_issued`), and **NO receipt ID or QR code**.
  - **`expired` with `refundedLate === true`:**
    - Prominent warning banner:
      - If `paymentStatus === 'refunded'`: *"Payment arrived after your reservation expired — refunded."*
      - If `paymentStatus === 'refund_pending'`: *"Payment arrived after your reservation expired — automatic refund in progress…"*
    - Note: no receipt issued and your purchase limit was not consumed.
  - **`expired` (no late payment):** *"Reservation expired — units returned to stock."* + link back to `/offers/${order.offerId}`.
  - **`payment_failed`:** *"Payment failed — units returned to stock."* + link back to `/offers/${order.offerId}`.
- On `404`: clear `"Order not found"` screen with `<DvAlert>` showing `requestId` and link back to `/orders`.

### 5.4 `/orders` — `MyPurchasesPage.tsx`
- Requires auth (redirect to `/login?next=/orders` if unauthenticated).
- Calls `useOrdersQuery()`.
- Optional client-side quick filter tabs (`All`, `Confirmed`, `Active holds`, `Gifts`).
- Renders list/cards of `MyOrderDto`:
  - Offer title, game name, quantity or serials (`#7`), created/confirmed time, total price, status badge.
  - Role pill: `"Gift to <displayName> (@username)"` (`buyer`) or `"Gift from <displayName> (@username)"` (`recipient`).
  - For `buyer` of confirmed gift: shows gift claim badge (`Link sent`, `Opened`, `Link expired`), **no receipt QR**.
  - For `expired` + `refundedLate`: inline banner *"Payment arrived after your reservation expired — refunded"*.
  - For `reserved`: shows `<DvCountdown>` + `"Finish checkout"` link to `/orders/${order.id}`.
  - For confirmed `self` or `recipient` (`order.receiptId !== null`): `"View receipt & QR"` button opening a modal (or navigating to `/orders/${order.id}`) displaying `receiptId` and `<DvQrCode />`.
- Empty state with link to browse drops (`/`).

### 5.5 `/gift/:token` — `GiftClaimPage.tsx`
- Must strictly enforce F2 / F3 / #8:
  - Wait for `useMeQuery()` to resolve. If unauthenticated, redirect to `/login?next=${encodeURIComponent('/gift/' + token)}`.
  - Once authenticated, render a centered Gift Card showing `"You received a DropVault gift"` and an explicit **"Open gift"** `<DvButton>` wired to `useClaimGiftMutation()` (`POST /api/gifts/claim { token }`).
  - **NEVER** call `claimGift` inside a `useEffect` (StrictMode double-invokes effects and would consume/conflict the single-use token!).
  - Button is disabled while `mutation.isPending`.
  - On `200 ClaimGiftResponse`: render the unlocked gift details (`offerTitle`, `gameName`, `giftedBy`, quantity/serials, `receiptId`, `<DvQrCode value={res.receipt.qrPayload} />`, and button to `/orders`).
  - On `409 ALREADY_CLAIMED`: render info panel *"You have already opened this gift. Your receipt and QR code are available in My Purchases."* with a primary button to `/orders`.
  - On `404 GIFT_LINK_INVALID` (wrong user, expired, or invalid token): render generic error panel *"This gift link is invalid, expired, or belongs to a different account."* with `<DvAlert>` showing `requestId` (never leaking token existence).

### 5.6 `/login` — `LoginPage.tsx`
- Reads `next` from URL search params; validates strictly (`isSafeNextPath`: starts with `/`, does not start with `//`, no backslashes; fallback `/`).
- If already logged in, redirects to `safeNext`.
- Username + password form calling `useLoginMutation()`. Shows `<DvAlert>` on `401 INVALID_CREDENTIALS` (with `requestId`).
- Includes a **"Demo accounts"** card listing `player1`–`player5` (password `player1234`) and `admin` (password `admin1234`) with one-click fill buttons (fills form fields so reviewer can inspect or click Sign in immediately).

### 5.7 `/admin/*` — `AdminPlaceholderPage.tsx`
- Role guard: if not logged in → redirect to `/login?next=/admin`; if `user.role !== 'admin'` → render `"403 — Admin access required"` screen with link to `/`.
- If `user.role === 'admin'`: minimal placeholder card (`"Back office UI is implemented in Step 8"`) so the `/admin` nav route exists cleanly without broken 404s.

---

## 6. `Referrer-Policy: no-referrer` on `/gift/*` in `apps/api/src/http/server.ts`

In `apps/api/src/http/server.ts` inside `spaFallback`:
```ts
spaFallback: (req, reply) => {
  reply.header('Cache-Control', 'no-cache');
  if (req.url === '/gift' || req.url.startsWith('/gift/')) {
    reply.header('Referrer-Policy', 'no-referrer');
  }
  return reply.sendFile('index.html');
},
```
Add 1 focused test in `apps/api/test/` verifying `GET /gift/some-token` returns `Referrer-Policy: no-referrer` when `WEB_DIST_DIR` is enabled.

---

## 7. Frontend Unit & Component Tests (`apps/web/test/`)

Write crisp, deterministic tests (Vitest + Testing Library + `userEvent`):
1. `apps/web/test/serial-picker.test.tsx`:
   - Renders all 4 states (`available`, `reserved_by_others`, `reserved_by_me`, `sold`).
   - Keyboard navigation: `ArrowRight`, `ArrowDown` (moves by column count), `ArrowLeft`, `ArrowUp`, `Home`, `End`, `Enter`/`Space` toggles available serial and does NOT select `sold` or `reserved_by_others` or `reserved_by_me`.
   - Enforces `maxSelectable`.
2. `apps/web/test/date-time-range-filter.test.tsx`:
   - Opens unified popover from a single trigger button.
   - Picks start date + start time and end date + end time inside the same popover, applies, and verifies ISO-8601 `from`/`to` emitted to `onChange`.
   - Shows validation error and blocks apply when `to < from`.
   - Clear resets range to `{}`.
3. `apps/web/test/gift-claim-page.test.tsx`:
   - Renders inside `<StrictMode>` while authenticated: verifies `POST /api/gifts/claim` is **NOT** called on mount (0 calls before clicking).
   - Clicking **"Open gift"** fires `POST /api/gifts/claim` once and renders the receipt ID + SVG QR code on `200`.
   - Handles `409 ALREADY_CLAIMED` (shows My purchases link) and `404 GIFT_LINK_INVALID` (shows generic invalid message + `requestId`).
   - Redirects to `/login?next=%2Fgift%2F<token>` when unauthenticated.
4. `apps/web/test/api-client.test.ts`:
   - Parses `ErrorBody` into `ApiError` with `code`, `message`, `requestId`.
   - `getOffers` serializes `game` slugs, `category`, `state`, `minPriceCents`, `maxPriceCents`, `opensFrom`, `opensTo` correctly.

---

## 8. `AI_LOG.md`

Append this prompt verbatim to `AI_LOG.md` in chronological order.

---

## 9. Verification Checklist (run all and report actual outputs)

1. `pnpm typecheck` — passes across all 5 packages (`@dropvault/web` included).
2. `pnpm test` — all unit & integration tests pass across `@dropvault/api`, `@dropvault/payments-mock`, and `@dropvault/web`.
3. `pnpm format:check` — all tracked files pass Prettier.
4. `pnpm --filter @dropvault/web build` — clean Vite production build with source maps (`dist/` generated without warnings/errors).
5. Rebuild and restart the Docker stack:
   ```bash
   docker compose up -d --build
   curl -fsS http://localhost:8080/api/health
   curl -fsSI http://localhost:8080/gift/test-token | grep -i referrer-policy
   ```
   Confirm `Referrer-Policy: no-referrer` is present on `/gift/test-token`, and confirm `http://localhost:8080/` serves the built SPA HTML (`Cache-Control: no-cache`) and `/assets/*` serves `immutable`.
6. Run `./scripts/verify.sh` — confirm all 5 proof KPIs still pass (`clockOffsetMs(after)=0`).
7. Quick end-to-end smoke check against `http://localhost:8080` (manual or Playwright/curl spot-check): catalog loads 150 seeded offers, login works, reserve → checkout → mock pay `"slow"` → `/orders/:id` polls and confirms with QR receipt, gift flow logs `gift.link_issued` and `/gift/:token` requires login + button click.

---

## 10. Commit Plan (real commits, conventional messages, do not squash, do not push)

1. `feat(web): add Mantine v8 custom theme, component layer, and typed API client`
2. `feat(web): add custom DateTimeRangeFilter and keyboard-accessible SerialPicker components`
3. `feat(web): implement catalog, offer detail, checkout/order status, My purchases, and gift claim pages`
4. `feat(api): send Referrer-Policy no-referrer on /gift/* SPA fallback`
5. `test(web): add component and API client tests for SerialPicker, DateTimeRangeFilter, and GiftClaimPage`
6. `docs(ai-log): append step 7 prompt`

When you finish implementation, validate it with using /test-audit
````


### Prompt 2
`/goal`
Address proposed fixes and add missing test cases

After each fix and a new test case run `/test-audit`  to make sure no new issue comes up.


### Prompt 3
`/goal`
Address proposed fixes and add missing test cases

After each fix and a new test case run `/test-audit`  to make sure no new issue comes up.


### Prompt 4
Update AI_LOG

## Conversation: DropVault Pre-Step-8 Hardening (Adversarial Review Fixes)

### Prompt 1
````
`/goal` 
# Prompt — DropVault Pre-Step-8 Hardening (Adversarial Review Fixes)

> Copy everything below the line into the coding agent as one prompt. It is self-contained: the agent does not need the review conversation.

---

You are fixing **9 findings (1 Blocker, 4 Risks, 4 Minors)** identified in an adversarial review of Steps 6–7 in `/Users/admin/Projects/DropVault` (`HEAD` at `1c03509`). Read `AGENTS.md` first and follow every rule in it.

Keep diffs minimal and strictly scoped to the 9 items below plus their regression tests and `AI_LOG.md`. Do not start Step 8 (back office UI) or modify backend API business logic.

---

## 1. [Blocker] Fix `DateTimeRangeFilter` dropdown clipped by `Card` `overflow: hidden`

- **Where:** `apps/web/src/components/DateTimeRangeFilter.tsx` (lines 265–276)
- **Bug:** Mantine's `Card` root stylesheet sets `overflow: hidden; position: relative`. `DateTimeRangeFilter` mounts inside `<DvCard>` on `CatalogPage` and sets `withinPortal={false}` on `<Popover>`, so in a real browser the entire opening-time range dialog is clipped below the bottom edge of the filter card and unusable.
- **Fix:**
  - Remove `withinPortal={false}` on `<Popover>` in `DateTimeRangeFilter.tsx` (use `withinPortal={true}` so the dropdown portals to `document.body` above any `overflow: hidden` container).
  - Keep `zIndex={300}` (via `Popover`'s `zIndex` prop or dropdown style), `closeOnEscape`, and `closeOnClickOutside`.
- **Regression test (`apps/web/test/date-time-range-filter.test.tsx`):**
  - Wrap `<DateTimeRangeFilter>` inside `<DvCard>` and assert that once opened, the `role="dialog"` element is rendered in the document outside the card element (`expect(card.contains(dialog)).toBe(false)`).

---

## 2. [Risk] Fix `OfferDetailPage` broken CSS grid below `lg` breakpoint

- **Where:** `apps/web/src/pages/OfferDetailPage.tsx` (lines 188–190 and line 315)
- **Bug:** `<SimpleGrid cols={{ base: 1, lg: 12 }}>` sets a 1-column grid on viewports `< lg` (`< 1200px`), while its two children hardcode inline `style={{ gridColumn: 'span 7' }}` and `style={{ gridColumn: 'span 5' }}`. Spanning 7/5 tracks inside a 1-column grid creates 6 implicit overflow tracks and breaks mobile/tablet layout.
- **Fix:**
  - Replace `<SimpleGrid cols={{ base: 1, lg: 12 }} spacing="lg">` and the two inline `gridColumn: 'span ...'` stacks with Mantine `<Grid gutter="lg">` containing `<Grid.Col span={{ base: 12, lg: 7 }}>` and `<Grid.Col span={{ base: 12, lg: 5 }}>`.

---

## 3. [Risk] Re-clamp `quantity` and `selectedSerials` when `maxAllowed` shrinks on `OfferDetailPage`

- **Where:** `apps/web/src/pages/OfferDetailPage.tsx` (lines 88–143 and 395–413)
- **Bug:** If `maxAllowed` drops during a 2s poll (e.g., `availableCount` drops from `5` to `2` while `quantity` is `4`) or when unchecking `"Buy as a gift"` drops `maxAllowed` below `selectedSerials.length`, neither `quantity` nor `selectedSerials` is clamped. `canSubmit` becomes `false` and the Reserve button silently disables while the UI still displays the stale higher count.
- **Fix:**
  - Compute `maxAllowed` before the clamping effects (defaulting safely when `!offer`).
  - Add a `useEffect` that:
    - When `maxAllowed >= 1` and `quantity > maxAllowed`: clamps `quantity` down to `maxAllowed` (and surfaces a clear inline note if it was reduced).
    - When `selectedSerials.length > maxAllowed`: trims `selectedSerials` to `prev.slice(0, maxAllowed)` and sets `staleSelectionNote` explaining that selection was adjusted to fit remaining stock/limit.
- **Regression test (`apps/web/test/offer-detail-page.test.tsx`):**
  - Test that selecting 2 serials while `"Buy as a gift"` is checked (when `selfRemaining === 1`) and then unchecking `"Buy as a gift"` trims selection to 1, displays the adjustment note, and keeps Reserve enabled; and test that a stock drop on poll clamps `quantity` to the new `maxAllowed`.

---

## 4. [Risk] Reset `claimMutation` when `:token` changes on `GiftClaimPage`

- **Where:** `apps/web/src/pages/GiftClaimPage.tsx` (lines 16–39)
- **Bug:** Navigating from `/gift/tokenA` (after a `200`, `404`, or `409`) to `/gift/tokenB` keeps `GiftClaimPage` mounted with stale `claimMutation` state, displaying `tokenA`'s receipt or error instead of the `"Open gift"` button for `tokenB`.
- **Fix:**
  - Reset mutation state whenever `token` changes (e.g., `const { reset } = claimMutation; useEffect(() => { reset(); }, [token, reset]);` — or split into a thin wrapper rendering `<GiftClaimView key={token} token={token} user={meQuery.data} />`).
- **Regression test (`apps/web/test/gift-claim-page.test.tsx`):**
  - Claim `/gift/token-a` (returns `404` or `200`), navigate to `/gift/token-b` in the same router, and assert the fresh `"Open gift"` button is rendered (and `token-a`'s error/receipt is gone) without auto-claiming `token-b`.

---

## 5. [Risk] Distinguish session-check errors (`5xx`/network) from `401` logged-out state

- **Where:**
  - `apps/web/src/pages/GiftClaimPage.tsx` (lines 21–32)
  - `apps/web/src/pages/OrderDetailPage.tsx` (lines 43–53)
  - `apps/web/src/pages/MyPurchasesPage.tsx` (lines 55–65)
  - `apps/web/src/pages/AdminPlaceholderPage.tsx` (lines 10–20)
- **Bug:** `apiClient.getMe()` maps `401` to `null` and throws `ApiError` on `5xx`/network failures, but all four auth-guarded pages check `if (!meQuery.data)` without checking `meQuery.isError`. A transient `503` or outage silently redirects authenticated users to `/login?next=...` instead of showing the error + `requestId` and a retry button.
- **Fix:**
  - Add a small shared component `apps/web/src/components/ui/SessionErrorCard.tsx` (exported from `src/components/ui/index.ts`) rendering `<DvAlert error={error} title="Unable to verify session" />` plus a `"Retry"` `<DvButton onClick={onRetry}>`.
  - In all four pages, check `if (meQuery.isError)` **before** `if (!meQuery.data)` and render `<SessionErrorCard error={meQuery.error} onRetry={() => void meQuery.refetch()} />`. Only redirect to `/login?next=...` when `!meQuery.isError && !meQuery.data`.
- **Regression test (`apps/web/test/login-and-admin.test.tsx` or `gift-claim-page.test.tsx`):**
  - Mock `GET /api/auth/me` returning `503 SERVER_BUSY` with a `requestId` on a protected route (e.g., `/orders` or `/gift/tok`), assert the user is **NOT** redirected to `/login`, and assert the error message, `requestId`, and Retry button are rendered (and clicking Retry re-fetches `/api/auth/me`).

---

## 6. [Minor] Align `DEMO_ACCOUNTS` display names with `apps/api/src/db/seed.ts`

- **Where:** `apps/web/src/pages/LoginPage.tsx` (lines 32–39)
- **Bug:** `DEMO_ACCOUNTS` shows `Bram`, `Cora`, `Dax`, `Eryn` instead of the actual seeded display names in `apps/api/src/db/seed.ts`.
- **Fix:** Update labels to match `seed.ts` verbatim:
  - `player1`: `Player 1 (Aria Vance)`
  - `player2`: `Player 2 (Kai Mercer)`
  - `player3`: `Player 3 (Nova Lin)`
  - `player4`: `Player 4 (Rook Sterling)`
  - `player5`: `Player 5 (Zara Kestrel)`
  - `admin`: `Admin (Vault Operator)`
- Update any affected assertion in `apps/web/test/login-and-admin.test.tsx` if it referenced an old label.

---

## 7. [Minor] Clamp fallback day in `DateTimeRangeFilter.updateActiveDate` to prevent month overflow

- **Where:** `apps/web/src/components/DateTimeRangeFilter.tsx` (lines 139–148)
- **Bug:** `new Date(viewYear, viewMonth, new Date().getDate(), ...)` overflows into the next month if today is the 29th–31st and `viewMonth` has fewer days (e.g., February).
- **Fix:**
  ```ts
  const maxDayInView = new Date(viewYear, viewMonth + 1, 0).getDate();
  const fallbackDay = Math.min(new Date().getDate(), maxDayInView);
  ```
  Use `fallbackDay` instead of raw `new Date().getDate()`.
- **Regression test (`apps/web/test/date-time-range-filter.test.tsx`):**
  - With `vi.useFakeTimers()` set to `new Date(2026, 0, 31, 12, 0, 0)` (Jan 31), navigate to February (`Next month`), click an hour before selecting a day, and assert the draft date stays in February (Feb 28, not Mar 3). Make sure `vi.useRealTimers()` runs in `finally`!

---

## 8. [Minor] Set `staleTime: 0` on `useReceiptQuery` to match D6

- **Where:** `apps/web/src/api/queries.ts` (lines 88–95)
- **Fix:** Change `staleTime: 60_000` to `staleTime: 0` so authenticated receipt responses are never stale-cached, matching D6 verbatim.

---

## 9. [Minor] Preserve observed stock counters on failure in `01-no-oversell-pooled.proof.ts`

- **Where:** `tests/proof/01-no-oversell-pooled.proof.ts` (lines 58–125)
- **Bug:** Assertions (`expect(...)`) inside the `Promise.all` worker callback reject before `admin.stock(drop.id)` and `setProofMeta(...)` run on lines 105–123, so a mid-burst `503` or checkout failure prints `stock=n/a` in the failure report.
- **Fix:**
  - Inside `Promise.all`, collect structured outcomes (including any unexpected `5xx`, non-201 winner reserve/checkout, or non-`applied` webhook delivery as a `'failed'` outcome record rather than throwing inside `map`).
  - Immediately after `Promise.all`, fetch `admin.stock(drop.id)` and call `setProofMeta(ctx, ...)` with the actual `total/available/reserved/sold` counters, and **then** assert zero `5xx`, zero unexpected failures, `50` winners, `450` `SOLD_OUT`, stock, orders, and invariants.
  - Never weaken any assertion — every previous condition must still be asserted strictly.

---

## 10. `AI_LOG.md`, Verification & Commits

1. Append this prompt verbatim to `AI_LOG.md`.
2. Run and report actual output for:
   - `pnpm typecheck`
   - `pnpm test` (all workspaces including new regression tests)
   - `pnpm format:check`
   - `pnpm --filter @dropvault/web build`
   - `docker compose up -d --build`
   - `./scripts/verify.sh` (confirm all 5 KPIs PASS and `clockOffsetMs(after)=0`)
3. Make clean conventional commits (do not squash, do not push):
   - `fix(web): portal DateTimeRangeFilter dropdown, fix OfferDetail responsive grid, and clamp shrinking limits`
   - `fix(web): reset GiftClaim mutation on token change, handle /me errors explicitly, and align demo names and receipt staleTime`
   - `fix(proof): record observed stock before failing assertions in 01-no-oversell-pooled`
   - `docs(ai-log): append pre-step-8 hardening prompt`

When you finish implementation, validate it with using `/test-audit` 
````


## Conversation: DropVault Step 8 Back Office Ui

### Prompt 1
````
`/goal` 
# Step 8 Prompt — Back Office UI (`apps/web`)

Implement **Step 8 (Back Office UI)** of DropVault in `/Users/admin/Projects/DropVault`, strictly following `AGENTS.md` and the approved architecture plan (`dropvault_plan.md`).

> **Scope rule:** All backend admin endpoints (`POST /api/admin/offers`, `GET /api/admin/offers/:id/stock`, `GET /api/admin/orders`) and shared Zod DTOs (`packages/shared/src/index.ts`) are already implemented and tested. Keep Step 8 strictly in `apps/web` (plus `.gitignore`/`.prettierignore` cleanup if needed for `*.history.md`). Do **not** modify backend schemas, state machines, or API contracts unless a genuine bug is discovered. Do **not** build fake/non-functional UI for the proposed extra capability ("Pause drop") — it will be written up in `DECISIONS.md` in Step 9.

---

## 0. Preflight & Hygiene

1. Read `AGENTS.md`, `apps/api/src/routes/admin.ts`, `packages/shared/src/index.ts` (Admin DTOs), `apps/web/src/App.tsx`, `apps/web/src/api/client.ts`, `apps/web/src/api/queries.ts`, and `apps/web/src/components/ui/DvBadge.tsx`.
2. Ensure `*.history.md` does not break `pnpm format:check`: add `*.history.md` to `.gitignore` and `.prettierignore` (or remove any stray untracked `*.history.md` file from the working tree).

---

## 1. Typed Admin API Client & TanStack Query Hooks

### `apps/web/src/api/client.ts`
Extend `createApiClient` with the three admin endpoints, validating every response with `@dropvault/shared` Zod schemas and using `cache: 'no-store'`:

- Export `type AdminOrdersParams = Partial<AdminOrdersQuery>`.
- Add `serializeAdminOrdersQuery(params: AdminOrdersParams): string` serializing `offerId`, `status`, `paymentStatus`, `page`, `pageSize` (omitting empty/undefined values).
- `createAdminOffer(body: CreateOfferRequest): Promise<OfferSummaryDto>`
  - `POST /api/admin/offers`, parsed with `OfferSummaryDto`.
- `getAdminOfferStock(offerId: string): Promise<OfferStockResponse>`
  - `GET /api/admin/offers/${encodeURIComponent(offerId)}/stock`, parsed with `OfferStockResponse`.
- `getAdminOrders(params?: AdminOrdersParams): Promise<AdminOrdersResponse>`
  - `GET /api/admin/orders${qs}`, parsed with `AdminOrdersResponse`.

### `apps/web/src/api/queries.ts`
Extend `queryKeys` and hooks (following D6: `staleTime: 0` for all live stock and admin order queries):

- Add query keys:
  - `adminOfferStock: (offerId: string) => ['admin', 'offerStock', offerId] as const`
  - `adminOrdersRoot: ['admin', 'orders'] as const`
  - `adminOrders: (filters: AdminOrdersParams) => ['admin', 'orders', filters] as const`
- `useCreateAdminOfferMutation()`
  - Calls `apiClient.createAdminOffer(body)`.
  - On success: invalidates `queryKeys.offersRoot` so both the storefront catalog and Back Office drop list immediately include the new drop.
- `useAdminOfferStockQuery(offerId: string | null | undefined, enabled = true)`
  - `enabled: Boolean(offerId) && enabled`, `staleTime: 0`, `refetchInterval: 2_000`.
- `useAdminOrdersQuery(filters: AdminOrdersParams, enabled = true)`
  - `enabled`, `staleTime: 0`, `placeholderData: keepPreviousData`.

---

## 2. Design System Extensions (`apps/web/src/components/ui/`)

### `apps/web/src/components/ui/DvBadge.tsx`
Extend `DvBadge` with two new typed badge kinds so all Back Office status indicators flow through the custom component layer:

- `kind: 'payStatus'`, `value: PayStatus`:
  - `pending` → `cyan` (`PENDING`)
  - `succeeded` → `teal` (`SUCCEEDED`)
  - `failed` → `red` (`FAILED`)
  - `refund_pending` → `orange` (`REFUND PENDING`)
  - `refunded` → `violet` (`REFUNDED`)
- `kind: 'webhookResult'`, `value: WebhookEventResult`:
  - `applied` → `teal` (`APPLIED`)
  - `duplicate` → `gray` (`DUPLICATE`)
  - `ignored_stale` → `yellow` (`IGNORED STALE`)
  - `late_refund` → `orange` (`LATE REFUND`)
  - `unknown_payment` → `red` (`UNKNOWN PAYMENT`)

### `apps/web/src/components/DateTimeRangeFilter.tsx`
Make two small, backwards-compatible enhancements so the Create Drop form can reuse the unified picker cleanly:

- Add optional props `dialogLabel?: string` (default `'Opening time range'`) and `emptyLabel?: string` (default `'Any opening time'`) — keeping all existing default strings intact so existing Catalog tests stay green.
- Keep `withinPortal={true}` so dropdowns inside `<DvCard>` (`overflow: hidden`) are never clipped.

---

## 3. Role-Protected Back Office Shell & Routing

### Replace `AdminPlaceholderPage.tsx` with `apps/web/src/pages/admin/`
Create a dedicated `apps/web/src/pages/admin/` directory and remove `AdminPlaceholderPage.tsx`:

- `apps/web/src/pages/admin/AdminLayout.tsx`
- `apps/web/src/pages/admin/AdminLiveStockPage.tsx`
- `apps/web/src/pages/admin/AdminCreateDropPage.tsx`
- `apps/web/src/pages/admin/AdminOrdersPage.tsx`

### Update `apps/web/src/App.tsx`
Mount nested routes under `/admin`:
- `/admin` (`<AdminLayout />`):
  - `index` → `<Navigate to="/admin/stock" replace />`
  - `stock` → `<AdminLiveStockPage />`
  - `drops/new` → `<AdminCreateDropPage />`
  - `orders` → `<AdminOrdersPage />`
  - `*` → `<Navigate to="/admin/stock" replace />`

### `AdminLayout.tsx` Security & Error Guard
1. `meQuery.isLoading` → centered `<Loader color="gold" />`.
2. `meQuery.isError` → `<SessionErrorCard error={meQuery.error} onRetry={() => void meQuery.refetch()} />` (never redirect on transient `503`/network failures).
3. `!meQuery.data` → `<Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />`.
4. `meQuery.data.role !== 'admin'` → render the `403 — Admin access required` card with a link back to `/` — **must return before rendering `<Outlet />`** so non-admin users trigger **zero** `/api/admin/*` requests (while the API independently enforces `403 FORBIDDEN`).
5. When `meQuery.data.role === 'admin'`: render a clean Back Office header (`Title`: `"Back Office"`, operator identity badge, and sub-navigation tabs/links for **Live Stock** `/admin/stock`, **Create Drop** `/admin/drops/new`, and **Orders & Webhooks** `/admin/orders`) above `<Outlet />`.

---

## 4. View 1 — Live Stock Monitor (`AdminLiveStockPage.tsx`)

Requirements from Brief §2.6 ("Live stock view per drop: available, reserved and sold, refreshing while a drop is live") and Plan D6:

- **Layout:** Use Mantine `<Grid gutter="lg">` with `<Grid.Col span={{ base: 12, lg: 5 }}>` (drop selector) and `<Grid.Col span={{ base: 12, lg: 7 }}>` (live stock monitor). Never use `<SimpleGrid>` with inline `gridColumn: 'span N'`.
- **URL sync:** Read/write `?offerId=<uuid>` via `useSearchParams()`.
  - If `?offerId=` is absent and drops have loaded, auto-select the first item on the current page.
  - If `?offerId=` is present (e.g., redirected after Create Drop or deep-linked from Orders), load its live stock even if that drop is not on page 1 of the drop selector list (fetch metadata via `useOfferQuery(selectedOfferId)` as a fallback when not in the current list page).
- **Drop Selector Panel (left column):**
  - Search input (`q`, debounced ~250ms) + `SegmentedControl` or `<Select>` state filter (`All | live | upcoming | sold_out | ended`) + paginated list (`pageSize: 12`, sorted `opens_at_desc` or selectable) via `useOffersQuery`.
  - Each selectable row/button shows drop title, game name, `<DvBadge kind="dropState" />`, `<DvBadge kind="stockType" />`, and `available / total` count (`dv-tabular`), with clear active highlight (`aria-pressed` / `aria-current`).
- **Live Stock Monitor Panel (right column):**
  - Polls `useAdminOfferStockQuery(selectedOfferId)` every **2 seconds** (`staleTime: 0`).
  - Header: offer title, game, category, `<DvBadge kind="stockType" />`, `<DvBadge kind="dropState" />`, opens/ends timestamps, and quick links:
    - **"Inspect orders"** → `/admin/orders?offerId=${selectedOfferId}`
    - **"View in storefront"** → `/offers/${selectedOfferId}`
  - **KPI Grid** (`<SimpleGrid cols={{ base: 2, sm: 4 }}>`, `dv-tabular dv-mono`):
    - **Total** (`stock.total`)
    - **Available** (`stock.available`)
    - **Reserved** (`stock.reserved`)
    - **Sold** (`stock.sold`)
  - `<DvStockMeter total={stock.total} available={stock.available} reserved={stock.reserved} sold={stock.sold} />`.
  - **Reconciliation Panel:**
    - When `stock.reconcile.ok === true`: teal status badge `"Reconciled"` + summary confirming counters match orders, player usage, and unit rows in a single DB snapshot, plus `"Last snapshot: <formatDateTime(stock.serverTime)>"`.
    - When `stock.reconcile.ok === false`: `<DvAlert tone="error" title="Inventory drift detected">` listing every entry in `stock.reconcile.diffs`.
  - Footer: `"Live polling every 2s"` indicator + manual **"Refresh now"** button (`void stockQuery.refetch()`).
  - Error states (`404`, `503`, etc.) rendered cleanly via `<DvAlert error={stockQuery.error} />`.

---

## 5. View 2 — Create Drop (`AdminCreateDropPage.tsx`)

Requirements from Brief §2.6 ("Create a drop: offer details, stock type and quantity, price, opening time, end time, per-player limit") and `CreateOfferRequest` in `packages/shared/src/index.ts`:

- **Form fields & exact server-aligned validation:**
  1. **Game (`gameId`):** Mantine `<Select>` populated from `useGamesQuery()` (ensure portal stays enabled — do not set `withinPortal: false`). Show loading/error state if games fail to load.
  2. **Title (`title`):** Required `<TextInput>`, trimmed `1..160` chars.
  3. **Description (`description`):** Optional `<Textarea>`, max `2000` chars.
  4. **Category (`category`):** `<Select>` for `currency_pack`, `skin`, `bundle`, `battle_pass` (using `formatCategory` labels).
  5. **Stock type (`stockType`):** `<SegmentedControl>` (`pooled` | `numbered`). Show short helper text: numbered stock pre-generates serials `#1..#N` (max `10,000`); pooled stock supports up to `100,000`.
  6. **Total stock (`totalStock`):** `<NumberInput>` integer `>= 1`, max `10,000` when `numbered` and `100,000` when `pooled`.
  7. **Per-player limit (`perPlayerLimit`):** `<NumberInput>` integer `1..100_000`.
  8. **Price in USD (`priceDollars` → `priceCents`):** `<NumberInput>` with `prefix="$"`, `decimalScale={2}`, `min={0.01}`, `max={100000}` → convert cleanly to integer cents (`Math.round(priceDollars * 100)`).
  9. **Drop window (`opensAt` / `endsAt`):**
     - Reuse `<DateTimeRangeFilter>` (`label="Drop window (opens → ends)"`, `dialogLabel="Drop window range"`, `emptyLabel="Select opening and closing times"`).
     - Provide 3 quick-fill preset buttons above/beside the picker so an operator can set common windows in one click:
       - **"Live now · 24h"** (`opensAt = now - 1m`, `endsAt = now + 24h`)
       - **"Opens in 5m · 2h"** (`opensAt = now + 5m`, `endsAt = now + 2h 5m`)
       - **"Opens in 1h · 24h"** (`opensAt = now + 1h`, `endsAt = now + 25h`)
     - Validate that both `opensAt` and `endsAt` are selected and `Date.parse(endsAt) > Date.parse(opensAt)`.
- **Pre-submit validation:**
  - Validate with `CreateOfferRequest.safeParse(payload)` (which also enforces `priceCents * Math.min(perPlayerLimit, totalStock) <= 2_147_483_647` and stock caps) and show clear inline validation error message(s) without firing a doomed request.
- **Submission & feedback:**
  - Submit via `useCreateAdminOfferMutation()`.
  - Disable submit button while `isPending`.
  - On error: render `<DvAlert error={createMutation.error} title="Failed to create drop" />` (displays `requestId`).
  - On `201 Created`: navigate straight to `/admin/stock?offerId=${created.id}` so the operator immediately sees the new drop's live stock and reconciliation status.

---

## 6. View 3 — Orders & Webhook History (`AdminOrdersPage.tsx`)

Requirements from Brief §2.6 ("Orders list with player, quantity or serials, time, payment status and webhook history"):

- **Filter Bar (`<DvCard>`):**
  - Read/sync `offerId`, `status`, `paymentStatus`, `page` with URL search params (`useSearchParams`) so `/admin/orders?offerId=<uuid>` works directly from Live Stock and survives refresh.
  - **Offer filter:** `<Select clearable searchable>` populated from loaded offers (`useOffersQuery({ sort: 'opens_at_desc', page: 1, pageSize: 100 })`), plus if the active `offerId` from URL isn't in that list, include it as an explicit option/active filter badge so the filter is always visible and clearable.
  - **Order status filter:** `<Select clearable>` (`reserved | confirmed | expired | payment_failed`).
  - **Payment status filter:** `<Select clearable>` (`pending | succeeded | failed | refund_pending | refunded`).
  - **Reset filters** button + **Refresh** button (`refetch()`).
  - Changing any filter resets `page` to `1`.
- **Orders Table (`<Table.ScrollContainer minWidth={860}>` inside `<DvCard>`):**
  - Columns:
    1. **Webhooks toggle:** Icon/button (`aria-expanded={isExpanded}`, `aria-label={`Toggle webhook history for order ${order.id}`}`) showing webhook count (e.g., `2`).
    2. **Offer & Order:** Offer title (link to `/admin/stock?offerId=${order.offerId}`), short monospace order ID, created time (`formatDateTime(order.createdAt)`), and confirmed time if present.
    3. **Player / Gift:** Buyer `displayName (@username)`. When `order.isGift`, render a clear secondary line/badge: `Gift → ${order.recipient.displayName} (@${order.recipient.username})`.
    4. **Units & Amount:** `order.serials ? formatSerials(order.serials) : `Qty ${order.quantity}`` + `formatPrice(order.amountCents)` (`dv-tabular dv-mono`).
    5. **Order Status:** `<DvBadge kind="orderStatus" value={order.status} />` + monospace `receiptId` (when non-null).
    6. **Payment Status:**
       - If `order.payment === null`: dimmed `"No checkout"`.
       - Else `<DvBadge kind="payStatus" value={order.payment.status} />`; if `order.refundedLate`, also display a clear orange badge `"Late refund"`; if `order.payment.refundRef`, show monospace `refundRef`.
  - **Expandable Webhook History Row:**
    - Rendered directly beneath the order row when expanded (multiple rows can be expanded independently via `Set<string>` of expanded order IDs; clear or keep gracefully across page changes).
    - Shows payment metadata (`Payment ID`, `Status`, `Refund Ref`, `Updated`) if `order.payment` is present.
    - Renders a nested table of `order.webhookEvents` with columns:
      - **Received** (`formatDateTime(ev.receivedAt)`, `dv-tabular`)
      - **Provider Event ID** (`ev.providerEventId`, `dv-mono`)
      - **Event Type** (`ev.eventType`, `dv-mono`)
      - **Result** (`<DvBadge kind="webhookResult" value={ev.result} />`)
    - If `order.webhookEvents.length === 0`: render `"No webhook events recorded yet."`
- **Pagination & Empty/Error States:**
  - Show `"Showing X–Y of Z orders"` + Mantine `<Pagination>` when `total > pageSize` (`pageSize: 25`).
  - Empty state card when `items.length === 0`.
  - `<DvAlert error={ordersQuery.error} />` on API errors.

---

## 7. Minor Carryover Polish (Optional, Keep Minimal)

- In `apps/web/src/pages/OfferDetailPage.tsx`: inside the Reserve panel on a live offer, if `meQuery.isLoading` render a small `<Loader size="sm" color="gold" />`, and if `meQuery.isError` render an inline `<DvAlert error={meQuery.error} title="Unable to verify session" />` + Retry button instead of falling through to `"Sign in to reserve"`.

---

## 8. Tests (`apps/web/test/`)

Add thorough Vitest + Testing Library tests without weakening any existing assertions:

1. **`apps/web/test/api-client.test.ts`:**
   - Test `createAdminOffer`, `getAdminOfferStock`, and `getAdminOrders` (including query string serialization for `offerId`, `status`, `paymentStatus`, `page`, `pageSize` and `cache: 'no-store'`).
2. **`apps/web/test/login-and-admin.test.tsx`:**
   - Update admin guard suite to test `AdminLayout` (replacing `AdminPlaceholderPage`):
     - Unauthenticated user redirects to `/login?next=%2Fadmin%2Fstock` (preserving nested path + query).
     - `/api/auth/me` returning `503` renders `SessionErrorCard` + Retry and does not redirect.
     - Non-admin `player` sees `403 — Admin access required` and triggers **zero** requests to `/api/admin/*`.
     - `admin` user renders the Back Office navigation and outlet.
3. **`apps/web/test/admin-create-drop.test.tsx`:**
   - Loads games from `GET /api/games`, validates `endsAt <= opensAt`, numbered `totalStock > 10_000`, and `priceCents * Math.min(perPlayerLimit, totalStock) > int4 max` client-side without calling `POST /api/admin/offers`.
   - Submits a valid numbered drop using a quick window preset (or `DateTimeRangeFilter`), asserts exact JSON body sent to `POST /api/admin/offers`, and verifies navigation to `/admin/stock?offerId=<created.id>`.
   - Surfaces `400`/`503` server error via `<DvAlert>` including `requestId`.
4. **`apps/web/test/admin-live-stock.test.tsx`:**
   - Lists drops, selects a drop, renders `total / available / reserved / sold`, `<DvStockMeter>`, and `"Reconciled"` badge when `reconcile.ok === true`.
   - Renders `"Inventory drift detected"` alert with all `reconcile.diffs` when `reconcile.ok === false`.
   - Deep-link `/admin/stock?offerId=<uuid>` for an offer not present in page 1 of `GET /api/offers` still loads and displays stock + offer details.
5. **`apps/web/test/admin-orders.test.tsx`:**
   - Renders orders table with buyer, gift recipient (`Gift → ...`), serials vs pooled quantity, `payment.status`, and `"Late refund"` + `refundRef` when `refundedLate === true`.
   - Expands a row to reveal the Webhook History sub-table with `providerEventId`, `eventType`, and `result` badges (`APPLIED`, `DUPLICATE`, `IGNORED STALE`, `LATE REFUND`), and shows empty message for an order with no webhook events.
   - Changing `status` / `paymentStatus` / `offerId` filters calls `GET /api/admin/orders` with the expected query parameters and resets `page` to `1`.

---

## 9. Verification & Git Hygiene

1. Append this prompt verbatim to `AI_LOG.md` (per `AGENTS.md` §10).
2. Run:
   ```bash
   pnpm typecheck && pnpm build && pnpm test && pnpm format:check
   ```
3. Verify against the running Docker stack:
   - `docker compose up --build`
   - `./scripts/verify.sh` (all 4 proof tests green, `clockOffsetMs(after)=0`)
   - Quick manual check in browser:
     - Log in as `player1` → `/admin` shows `403 — Admin access required` and Back Office nav link is hidden.
     - Log in as `admin` → create a new numbered drop → redirected to Live Stock showing `available = total` and `"Reconciled"` → reserve/pay as `player1` in another session → watch Live Stock update on 2s poll → inspect the order and its expandable Webhook History in `/admin/orders`.
4. Commit in clean, logical conventional commits (e.g., API/UI primitives → Back Office pages → tests → `AI_LOG.md`). Never squash or push.

When you finish implementation, validate it with using `/test-audit` 
````

### Prompt 2
`/goal`
Address proposed fixes and add missing test cases

After each fix and a new test case run `/test-audit` to make sure no new issue comes up.

### Prompt 3
````
/goal
# Step 8 Fixes Prompt — Back Office Polling & Out-of-Range Pagination Hardening

Apply these 3 small, focused fixes from the Step 8 adversarial review in `/Users/admin/Projects/DropVault`. Keep diffs minimal and strictly scoped to `apps/web` (plus `AI_LOG.md`).

---

## 1. [Risk] Stop Polling Full `GET /api/offers/:id` (`units` payload) from `AdminLiveStockPage`

- **Files:**
  - `apps/web/src/api/queries.ts`
  - `apps/web/src/pages/admin/AdminLiveStockPage.tsx`
- **Problem:** When the selected drop is not on the currently displayed drop-selector page, `AdminLiveStockPage` calls `useOfferQuery(selectedOfferId)` solely to read static metadata (`title`, `gameName`, `category`, `opensAt`, `endsAt`). Because `useOfferQuery` hardcodes `refetchInterval: 2_000`, it polls `GET /api/offers/:id` (including up to `10,000` `units` rows on numbered drops) every 2 seconds in parallel with `GET /api/admin/offers/:id/stock`.
- **Fix:**
  1. In `apps/web/src/api/queries.ts`, extend `useOfferQuery` with an optional second parameter:
     ```ts
     export function useOfferQuery(
       id: string | undefined,
       options?: { refetchInterval?: number | false },
     ) {
       return useQuery({
         queryKey: queryKeys.offer(id ?? ''),
         queryFn: () => apiClient.getOffer(id!),
         enabled: Boolean(id),
         staleTime: 0,
         refetchInterval: options?.refetchInterval ?? 2_000,
       });
     }
     ```
  2. In `apps/web/src/pages/admin/AdminLiveStockPage.tsx`, pass `{ refetchInterval: false }` to the fallback metadata query:
     ```ts
     const fallbackOfferQuery = useOfferQuery(
       shouldFetchFallback ? selectedOfferId! : undefined,
       { refetchInterval: false },
     );
     ```
- **Regression test (`apps/web/test/admin-live-stock.test.tsx`):**
  - Under fake timers, render `/admin/stock?offerId=<DEEP_OFFER.id>` (absent from page 1 of `GET /api/offers`), advance timers by `4_500` ms, and assert:
    - `GET /api/admin/offers/<id>/stock` IS polled multiple times (`>= 3` calls).
    - `GET /api/offers/<id>` is called **exactly once** (never re-polled).

---

## 2. [Minor] Stop 2s Polling on Terminal `4xx` Errors in `useAdminOfferStockQuery`

- **File:** `apps/web/src/api/queries.ts`
- **Problem:** Opening `/admin/stock?offerId=<unknown-or-invalid>` keeps polling `GET /api/admin/offers/:id/stock` every 2 seconds indefinitely after a terminal `400`/`404` response.
- **Fix:**
  - Import `ApiError` from `./client.js` in `apps/web/src/api/queries.ts`.
  - In `useAdminOfferStockQuery`, replace `refetchInterval: 2_000` with:
    ```ts
    refetchInterval: (query) => {
      const err = query.state.error;
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        return false;
      }
      return 2_000;
    },
    ```
  - This stops futile `4xx` polling loops while still automatically recovering on transient `503`/network errors (and manual Retry still works).
- **Regression test (`apps/web/test/admin-live-stock.test.tsx`):**
  - Under fake timers, return `404 NOT_FOUND` for `/api/admin/offers/<id>/stock`, advance timers by `4_500` ms, and assert the stock endpoint was called **only once** (not re-polled), while the error alert + Retry button remain visible and clicking Retry triggers a second fetch.

---

## 3. [Minor] Escape Hatch for Out-of-Range `?page=N` Empty State in `AdminOrdersPage`

- **File:** `apps/web/src/pages/admin/AdminOrdersPage.tsx`
- **Problem:** Visiting `/admin/orders?page=2` (with no other filters) when `total <= 25` renders `"No orders found"`, hides `"Reset all filters"` (`hasFilters` is `false`), and hides `<Pagination>` (`data.total > PAGE_SIZE` is `false`), leaving no in-UI control to return to page 1.
- **Fix:**
  1. In the empty state (`data && data.items.length === 0`), if `page > 1`, render a `"Go to page 1"` button (calling `updateParams(() => {}, true)`) alongside or instead of `"Reset all filters"` when `hasFilters` is false.
  2. Render `<Pagination>` when `data && (data.total > PAGE_SIZE || page > 1)` (using `total={Math.max(totalPages, 1)}` so page 1 is always reachable).
- **Regression test (`apps/web/test/admin-orders.test.tsx`):**
  - Render `/admin/orders?page=2` where `GET /api/admin/orders` returns `{ items: [], total: 5, page: 2, pageSize: 25 }` for `page=2` and populated items for `page=1`.
  - Assert `"No orders found"` is shown AND clicking `"Go to page 1"` navigates back to `/admin/orders` (page 1) and renders the orders.

---

## Verification & Commit

1. Append this prompt verbatim to `AI_LOG.md`.
2. Run:
   ```bash
   pnpm typecheck && pnpm build && pnpm test && pnpm format:check
   ```
3. Commit with a conventional commit message (e.g., `fix(web): disable fallback offer polling on live stock, stop 4xx stock polling, and handle out-of-range orders page`). Do not squash or push.

When you finish implementation, validate it with using `/test-audit`
````


### Prompt 4
`/goal` 
Address proposed fixes and add missing test cases

After each fix and a new test case run `/test-audit` to make sure no new issue comes up.


## Conversation: DropVault Step 9 Final Docs And Clean-Room Verification

### Prompt 1
````
/goal 
# Prompt — DropVault Step 9: Final Docs (`README.md`, `DECISIONS.md`, `AI_LOG.md`) & Clean-Room Verification

> Copy everything below the line into the coding agent as one prompt. It is self-contained and strictly grounded in the current DropVault codebase (`main` @ `d05ae4b`).

---

You are implementing **Step 9 (final documentation & clean-room submission verification)** of **DropVault** in `/Users/admin/Projects/DropVault`. Steps 1–8 (workspace, Postgres schema + seed, API core, inventory/webhook/gift/admin endpoints, mock payment provider, deterministic proof tests + verify skills, player React UI, and Back Office UI) are implemented, tested, and committed on `main`. Read `AGENTS.md` first and follow every rule in it.

Your job in this step is to:
1. Complete **`README.md`** for a reviewer starting from a clean machine.
2. Create **`DECISIONS.md`** covering all 7 architectural decisions, all written Engineering KPIs (Caching, Latency, Security, Scale, Own KPI), the Failure-Modes Register (F1–F12), the proposed **"Pause Drop"** back-office capability, and the **AI Workflow** section with real, commit-backed examples where AI was wrong and how it was caught.
3. Sync **`AGENTS.md`** (add `DECISIONS.md` and `scripts/verify.sh` to the Repo Map) and **`AI_LOG.md`** (append this prompt verbatim).
4. Execute **clean-room build, proof-test, static, and repo-hygiene verification** and report real measured outputs (including cold Docker build time).

---

## 0. Ground Rules for This Step

- **Docs & verification only.** Do **not** modify application code, SQL migrations, or tests unless clean-room verification exposes a genuine bug (if one appears, stop and report it before making invasive changes).
- **Verify every claim against actual code.** Read the referenced source files before citing file paths, SQL behavior, headers, config defaults, test names, or commit SHAs. Never invent or approximate implementation details — reviewers will question every written claim live against the code.
- **Keep writing crisp, concrete, and engineering-dense.** No marketing fluff, no filler paragraphs. Use tables, short bullets, and Mermaid diagrams where they add clarity.
- **Format compliance.** All modified/created Markdown files must pass `pnpm format:check` (Prettier).
- **Real commit history.** Make clean conventional commits as listed in §6. Do not squash; do not push.

---

## 1. Update `README.md`

Replace the minimal Step 1 `README.md` with the final reviewer-ready README. Keep it concise (~150–220 lines) and verify every command, URL, port, and credential against `compose.yaml`, `.env.example`, `scripts/bootstrap.sh`, `scripts/verify.sh`, and `apps/api/src/db/seed.ts`.

Required sections:

1. **Overview & Architecture:**
   - What DropVault does: limited-drop store for in-game offers with pooled and numbered (`#1..#N`) stock, short-lived reservations (`RESERVATION_TTL_SECONDS`, default `420s`), webhook-confirmed payments via an interactive mock provider, one-time expiring gift claim links, and a role-protected Back Office.
   - Core architectural principle: **PostgreSQL 16 is the single source of truth** (no server cache in v1); every inventory/order/payment state transition is a conditional `UPDATE`/upsert guarded by expected from-state under `READ COMMITTED`, backed by DB `CHECK` constraints.
   - Compact service/port summary table (`api` + built SPA on `http://localhost:8080`, `payments-mock` on `http://localhost:4000`, `postgres` on `127.0.0.1:5432`, `proof-tests` under `--profile test` hitting `http://api:3000` directly).
   - Brief repository layout pointing to `packages/shared`, `apps/api`, `apps/payments-mock`, `apps/web`, `tests/proof`, `db/migrations`, `DECISIONS.md`, `AGENTS.md`, `CLAUDE.md`, `AI_LOG.md`.

2. **Quick Start (2 Commands, Clean Machine < 10 min):**
   ```bash
   ./scripts/bootstrap.sh
   docker compose up --build
   ```
   - Explain briefly what each command does:
     - `./scripts/bootstrap.sh` checks Docker + Compose v2 and creates `.env` (mode `600`, git-ignored) from `.env.example` with 4 independent 32-byte random secrets (`POSTGRES_PASSWORD`, `WEBHOOK_SECRET`, `PROVIDER_API_KEY`, `TEST_CONTROL_TOKEN`). Re-running it keeps `.env` unless `--force` is passed.
     - `docker compose up --build` builds one shared multi-stage image (`dropvault:local`), starts Postgres 16, runs SQL migrations automatically at API boot under `pg_advisory_lock`, seeds the DB if empty, and starts `api` (`http://localhost:8080`) and `payments-mock` (`http://localhost:4000`).
   - Mention `GET http://localhost:8080/api/health` (`status: "ok"`, `db: "up"`, `clockOffsetMs: 0`).

3. **Seeded Data & Test Accounts:**
   - Exact seeded accounts table (verified against `apps/api/src/db/seed.ts`):
     - `admin` / `admin1234` — **Vault Operator** (`admin`)
     - `player1` / `player1234` — **Aria Vance** (`player`)
     - `player2` / `player1234` — **Kai Mercer** (`player`)
     - `player3` / `player1234` — **Nova Lin** (`player`)
     - `player4` / `player1234` — **Rook Sterling** (`player`)
     - `player5` / `player1234` — **Zara Kestrel** (`player`)
   - Note what the relative-time seed creates: **3 games** (`Aether Rift`, `Iron Horizon`, `Neon Drifters`), **150 offers** across all 4 categories and all 4 derived drop states (`upcoming`, `live`, `sold_out`, `ended`) — including **2 featured drops opening at `+5m` and `+15m`** from seed time, plus consistent purchase/payment/usage history for `sold_out` offers so reconciliation passes with zero drift.
   - Re-seed command (regenerates fresh relative-time windows; refused when `APP_ENV=production`):
     ```bash
     docker compose exec api node apps/api/dist/seed.js --reset
     # or on host:
     pnpm seed -- --reset
     ```

4. **Using Gift Links (Log Delivery):**
   - When a gift order is confirmed by webhook, the API logs one structured JSON line after commit with `event: "gift.link_issued"`.
   - Exact command to extract the claim link:
     ```bash
     docker compose logs api | grep gift.link_issued
     ```
   - Explain the claim flow: recipient must log in (`?next=/gift/<token>` preserves the token across login) and click **Open gift**. A wrong logged-in user gets `404 GIFT_LINK_INVALID` without consuming the token; the rightful recipient reopening an already-claimed link gets `409 ALREADY_CLAIMED`.

5. **Running Proof Tests & Verify Skill:**
   - Command:
     ```bash
     ./scripts/verify.sh
     ```
     (Runs `docker compose --profile test run --rm --no-deps proof-tests` sequentially `00`→`04` and prints the pass/fail table with stock numbers.)
   - Multi-run flakiness check:
     ```bash
     PROOF_REPEAT=5 ./scripts/verify.sh
     ```
   - Mention the verify skill entry points: `.agents/skills/verify-dropvault/SKILL.md` (primary) and `.claude/skills/verify-dropvault/SKILL.md` (reference), both invoking `./scripts/verify.sh`.
   - **Important operational warning (from plan):** Run `./scripts/verify.sh` **when nobody is actively demoing the store**. Proof Test #4 advances the in-memory `ControllableClock` by `TTL + 1s` for ~1 second and resets it to `0` in `afterAll` (and `globalSetup`). While advanced, the 1-second reservation sweeper can expire active manual reservations early (and any real payment landing during that window would be auto-refunded). After `verify.sh` completes, confirm `clockOffsetMs` is `0` on `GET http://localhost:8080/api/health`.

6. **Local Development & Debugging:**
   - Host dev workflow:
     ```bash
     docker compose up -d postgres
     pnpm dev
     ```
     - API: `http://localhost:3000` (Node inspector `:9229`)
     - Payments mock: `http://localhost:4000` (Node inspector `:9230`)
     - Web (Vite dev server with `/api` proxy): `http://localhost:5173`
   - Quality gate commands: `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm format:check`.
   - Debugging highlights: `.vscode/launch.json` (4 configs: Launch API, Launch Mock, Attach API `:9229`, Debug proof tests), structured `pino` JSON logs with `x-request-id` correlation (echoed on every response and error body `{ code, message, requestId }`), Postgres slow-query/lock-wait flags (`log_lock_waits=on`, `deadlock_timeout=1s`, `log_min_duration_statement=100`), Back Office live reconciliation badge, and mock provider delivery log on `/pay`.

7. **What Was Cut / Out of Scope for v1 (and Why):**
   - Concise bullet list with clear rationale (pointing to `DECISIONS.md` for details):
     - **No server-side cache / Redis** — Postgres is the sole source of truth for correctness and simplicity; caching & scale design is written up in `DECISIONS.md`.
     - **No email server / Mailpit** — gift claim links are logged (`gift.link_issued`) to keep setup at 2 commands and minimal containers; recipient login is required to claim.
     - **No extra infrastructure containers (`nginx`, `dbmate`, `compose.dev.yaml`, `pg_stat_statements`)** — API serves the built SPA via `@fastify/static` (same-origin, no CORS, no proxy connection cap), runs SQL migrations at boot under `pg_advisory_lock`, and host `pnpm dev` handles hot-reload/debugging cleanly.
     - **No player registration / password reset** — seeded accounts satisfy the demo scope.
     - **No "Pause Drop" implementation** — specified as the proposed Back Office capability in `DECISIONS.md` (no fake/stubbed UI).
     - **No gift link re-send or gift-hold rate limiting** — raw tokens are never stored (only sha256 hash); gift-hold griefing mitigations are documented in `DECISIONS.md` (F4).
     - **No manual admin refund button / multi-currency / i18n / cloud deployment** — explicitly out of scope or deferred in favor of rock-solid inventory, webhook, and expiry correctness.

---

## 2. Create `DECISIONS.md`

Create `/Users/admin/Projects/DropVault/DECISIONS.md`. Before writing, inspect the cited source files (`db/migrations/0001_init.sql`, `apps/api/src/services/inventory.ts`, `apps/api/src/routes/webhooks.ts`, `apps/api/src/payments/state-machine.ts`, `apps/api/src/payments/signing.ts`, `apps/api/src/jobs/sweeper.ts`, `apps/api/src/jobs/refunds.ts`, `apps/api/src/clock.ts`, `apps/api/src/db/pool.ts`, `apps/api/src/auth/password.ts`, `apps/api/src/routes/auth.ts`, `apps/api/src/routes/catalog.ts`, `apps/api/src/routes/orders.ts`, `apps/api/src/routes/admin.ts`, `apps/api/src/http/server.ts`, `apps/web/src/api/queries.ts`) so every single detail matches the code.

Required structure:

### Part 1 — The 7 Architectural Decisions (Brief §4)
For **each** of D1–D7, explicitly include **Options considered**, **Choice**, **How it works in DropVault** (with exact file references), and **Trade-off accepted**:

1. **D1 — Inventory Model (`mix`):**
   - Pooled = counters on `offers` (`available_count`, `reserved_count`, `sold_count`, `total_stock`) + `orders` as reservation ledger.
   - Numbered = one row per unit in `units (offer_id, serial)` (`available | reserved | sold`, `order_id`) + the same counter triple on `offers` updated in the same transaction.
   - Shared `CHECK (available_count + reserved_count + sold_count = total_stock)` and `CHECK ((status = 'available') = (order_id IS NULL))` backstops.
   - Trade-off: hot-row serialization on pooled `offers` row (~500–1,000 reserves/s per drop); numbered losers fail at `units` lock without touching `offers`.

2. **D2 — Concurrency Control (`atomic conditional updates / implicit row locks under READ COMMITTED`):**
   - Pooled: single conditional `UPDATE offers ... WHERE id=$1 AND available_count >= $q AND opens_at <= $now AND $now < ends_at` relying on Postgres `EvalPlanQual` re-check after lock wait.
   - Numbered: explicit serials locked in ascending order (`ORDER BY serial FOR UPDATE`, all-or-nothing rollback if fewer rows); "any available" via `ORDER BY serial LIMIT $q FOR UPDATE SKIP LOCKED`.
   - Per-player limit: single-statement upsert into `player_offer_usage` with guarded `ON CONFLICT DO UPDATE ... WHERE held + purchased + EXCLUDED.held <= (SELECT per_player_limit FROM offers WHERE id = $1)` — safe even for a first-time player firing 20 parallel requests; charged to `recipient_id`.
   - Idempotency: required `Idempotency-Key` UUID header on reserve (`UNIQUE (buyer_id, idempotency_key)`); idempotent checkout via `INSERT INTO payments ... ON CONFLICT (order_id) DO NOTHING`.
   - **Global lock order:** `payment → order → usage → units → offer` (ascending serial order within `units`).
   - **No external I/O while holding a pooled connection / inside a transaction** (prevents pool deadlock between checkout/refund and inbound webhook).
   - Pool & timeout policy: `DB_POOL_MAX=20`, `connectionTimeoutMillis=10_000`, `lock_timeout=3000`, `statement_timeout=5000`, `idle_in_transaction_session_timeout=10000`; `55P03`/`57014`/acquire timeout → `503 SERVER_BUSY` + `Retry-After: 1`.

3. **D3 — Reservation State & Expiry (`Postgres ledger + 1s sweeper + write-time expiry guard`):**
   - Reservation lives in `orders` (`status='reserved'`, immutable `expires_at = now + RESERVATION_TTL_SECONDS`). No extend endpoint.
   - Single-flight 1s `ReservationSweeper` (`batchSize=200`, `FOR UPDATE SKIP LOCKED`) sharing `releaseOrder()` with payment failure; `sweepNow()` awaits any in-flight tick, then runs a fresh pass with fresh `clock.now()` and `FOR UPDATE` (no `SKIP LOCKED`) so Test #4 is deterministic.
   - Correctness does not depend on sweeper cadence: checkout and webhook confirmation enforce `status='reserved' AND expires_at > $now`.
   - Injected `Clock` interface (`SystemClock` vs `ControllableClock` when `TEST_CONTROLS=true`; refused when `APP_ENV=production`); `clock.now()` read once per unit of work; never SQL `now()` / `Date.now()` in domain logic. Explain clock reset safety and demo warning.

4. **D4 — Webhook Handling (`HMAC signature → append-only webhook_events → state machine under payment row lock`):**
   - Raw-body HMAC-SHA256 verification on `X-Signature: t=<unix>,v1=<hex>`, `timingSafeEqual`, real wall-clock skew ≤ 5 min; invalid → `401`, no DB write.
   - Append-only `webhook_events` audit log (`applied | duplicate | ignored_stale | late_refund | unknown_payment`).
   - Row lock `SELECT ... FROM payments WHERE id = $1 FOR UPDATE`, pure transition function `nextPaymentState(current, event)`, conditional `UPDATE`, always `200` ack for valid signatures.
   - Include the Mermaid `stateDiagram-v2` payment state machine.

5. **D5 — Late Payment (`never oversell, always auto-refund`):**
   - If `succeeded` arrives after reservation expired (or after `failed`), payment transitions to `refund_pending`, order stays `expired`, no stock moves.
   - Post-commit `RefundWorker` calls `POST /refunds` on payments-mock using `payment.id` as idempotency key until `refunded`.
   - Viewer-shaped visibility: buyer sees late-refunded gift in My Purchases (`refunded (late)`, no receipt QR); recipient never sees unconfirmed/late-refunded gifts; Back Office shows `refunded` + `Late refund` badge + `refundRef` + full webhook history.
   - Trade-off & future option (30s post-expiry grace window before releasing stock).

6. **D6 — Caching (`no server cache in v1`):**
   - Exact implemented headers & client caching table (verified against `server.ts`, `catalog.ts`, `queries.ts`):
     - Built hashed `assets/*`: `Cache-Control: public, max-age=31536000, immutable`
     - `index.html` / SPA fallback: `Cache-Control: no-cache`
     - `GET /api/games`: `Cache-Control: public, max-age=300` (and TanStack Query `staleTime: 5 min`)
     - All other `/api/*` and `/__test/*`: `Cache-Control: no-store`
     - Client TanStack Query: catalog `staleTime: 5_000` (`keepPreviousData`); offer detail & admin stock `staleTime: 0` + 2s poll (`AdminLiveStockPage` stops polling on terminal `4xx` and does not poll fallback full offer payload); order status 1s poll while `reserved`/`pending`/`refund_pending`; `/me`, `/orders`, `/receipts` `staleTime: 0`.
   - **Never cached:** reserve/checkout responses, any stock figure used to decide a sale, orders, payments, My Purchases, receipts, gift claims, admin endpoints, authenticated responses.
   - Future caching design: 1–2s CDN micro-cache on anonymous `GET /api/offers` (normalized query string key, TTL-only invalidation — never event-based due to high write churn; write path always hits Postgres).

7. **D7 — Data Store & Consistency Guarantees (`single PostgreSQL 16 primary`):**
   - ACID, `synchronous_commit=on`, `READ COMMITTED` + EvalPlanQual, ordered `FOR UPDATE [SKIP LOCKED]`, DB `CHECK`/`UNIQUE`/`PK` invariants, read-your-writes (no read replicas in v1). Sessions also in Postgres.

---

### Part 2 — Engineering KPIs (Brief §3)

1. **KPI Overview Table:** Include all 4 proven automated KPIs (`01`–`04`), Time to first run (`< 10 min`), and the 5 written KPIs below.
2. **Caching (Written KPI):** Concise summary of what would be cached, exact cache key format, invalidation strategy, and what is never cached (tightly aligned with D6).
3. **Latency (Written KPI):**
   - Concrete targets (e.g., Catalog `GET /api/offers`: p50 `< 25 ms`, p95 `< 80 ms`, p99 `< 180 ms`; Reserve `POST /api/offers/:id/reserve`: p50 `< 30 ms`, p95 `< 100 ms`, p99 `< 250 ms` under normal load, bounded by `lock_timeout=3s` / `statement_timeout=5s` → `503 SERVER_BUSY` under extreme hot-row contention).
   - What threatens each target in this codebase:
     - Catalog: `ILIKE '%...%'` full scans on `title`/`description` without `pg_trgm` GIN index, polling amplification from thousands of browsers, large `units` payload on `GET /api/offers/:id` for 10k-serial drops.
     - Reserve: hot-row lock queue on a single pooled `offers` row, connection pool queuing (`max: 20`), concurrent sweeper batches touching overlapping offers, lock/statement timeouts under burst load.
4. **Security (Brief §3.1 — Code + Written KPI):**
   - **Implemented in v1** (every item verified in code):
     - Password hashing: `node:crypto` `scrypt` (`N=16384, r=8, p=1, keylen=64, 16-byte salt`), cost-parameter DoS bounds on verify, `timingSafeEqual`, dummy scrypt hash on unknown username to reduce timing leaks (`apps/api/src/auth/password.ts`, `routes/auth.ts`).
     - Sessions & cookies: 32-byte random opaque token stored as SHA-256 hash in `sessions`; `dv_session` cookie set `HttpOnly`, `SameSite=Lax`, `Secure` when `PUBLIC_APP_URL` is `https://`; session rotated on login.
     - Server-side authorization & anti-enumeration: `requireRole('admin')` on all `/api/admin/*`; player orders/receipts scoped to viewer (`buyer_id` / confirmed `recipient_id`), returning `404` (never `403`) on unauthorized order/receipt IDs.
     - Unguessable IDs & tokens: receipt IDs `'rcpt_' + base64url(16 random bytes)` (128-bit entropy); gift claim tokens 32 random bytes (256-bit entropy), SHA-256 hashed at rest, expiring, single-use, recipient-bound inside the atomic `UPDATE ... WHERE`, plus `Referrer-Policy: no-referrer` on `/gift/*` HTTP fallback and `<meta>`.
     - Webhook & checkout integrity: HMAC-SHA256 over raw body (`X-Signature`), `timingSafeEqual`, 5-minute real wall-clock skew; signed checkout redirect URLs; `X-API-Key` on provider refund/simulate endpoints.
     - Config, validation & logging hygiene: strict Zod request + startup env schemas (`TEST_CONTROLS=true` refused under `APP_ENV=production`), pino redaction (`authorization`, `cookie`, `x-test-token`, `x-api-key`, `set-cookie`, `*.password`), zero secrets committed (`.env` git-ignored, generated by `bootstrap.sh`).
   - **Before production (what we would add):**
     - Enforce HTTPS/TLS termination + HSTS + unconditional `Secure` cookies; explicit CSRF token or strict `Origin`/`Sec-Fetch-Site` validation on state-changing routes.
     - Multi-layer rate limiting (per-IP, per-account, per-offer) and bot protection / proof-of-work or CAPTCHA challenge at drop opening (including gift-hold griefing controls — F4).
     - Replace gift-link log lines with an authenticated transactional email/notification provider so raw claim tokens never appear in logs.
     - Move secrets to AWS Secrets Manager / KMS with automated rotation; harden container image (multi-stage prod target without `devDependencies`, read-only rootfs, minimal capabilities).
     - Strict CSP headers, `pg_trgm` / query cost caps, account lockout / brute-force throttling on `/api/auth/login`, and immutable security audit logs.
5. **Scale (Brief §3.2 — ~Half a Page, Written Only):**
   - Scenario: **300,000 concurrent players open the store in the first 10 seconds of a drop with 10,000 units** (~30,000 req/s initial wave, plus 2s polling = up to 150,000 read req/s if uncached).
   - **What breaks first (in order):**
     1. *API ingress & read path:* 300k browsers loading catalog + polling `GET /api/offers/:id` every 2s overwhelms a single Node process and instantly exhausts the 20-connection Postgres pool (`503 SERVER_BUSY`). For a 10,000-unit numbered drop, returning all 10k unit statuses per poll multiplies bandwidth and serialization cost.
     2. *Single-row lock contention on `offers`:* Even after reads are offloaded, 300k reserve attempts contending on 1 pooled `offers` row (lock hold ~1–2 ms → ~500–1,000 tx/s ceiling) causes massive lock queues and `lock_timeout=3s` (`55P03`) failures.
     3. *Sweeper & refund worker co-location:* Running background workers inside every horizontally scaled API replica creates redundant polling and competes with request pool capacity.
   - **What we would change:**
     1. *Edge & Read Offload:* Serve SPA and 1–2s micro-cached anonymous catalog/stock snapshots from CDN; for numbered drops, split offer metadata from a compact bitmask/paged availability snapshot cached 1s at the edge (or push deltas via SSE/WebSocket fan-out). Never read from the primary for browsing — use read replicas behind the micro-cache, keeping reserve/checkout strictly on the primary.
     2. *Admission Control (Virtual Waiting Room):* Put a token-gated waiting room in front of drop opening that admits players at a controlled rate (e.g., 1,000–2,000/s) using signed short-lived admission tokens; reject bots/excess traffic at the edge before it touches origin.
     3. *Write-Path Sharding / Pre-Filtering:* For pooled drops, shard the hot offer counter into `K` buckets (e.g., 16–32 rows in `offer_stock_shards`, each with `CHECK (available >= 0)`) or use an atomic Redis reservation gate (Lua/DECR) with durable async write-through / Postgres confirmation, removing single-row lock serialization. For numbered drops, contention is already distributed across 10k rows; use `SKIP LOCKED` for "any available" and fast-fail taken serials.
     4. *Decoupled Async Pipelines:* Decouple payment webhook ingestion (verify signature at edge/API → enqueue to SQS → idempotent consumer pool with RDS Proxy) and run the reservation sweeper + refund worker as dedicated worker services.
   - **AWS Services Mapping:**
     - **Edge / Ingress:** Amazon CloudFront + AWS WAF (Rate-Based Rules + Bot Control) + CloudFront Functions (waiting-room gate) + ALB.
     - **Compute:** Amazon ECS on Fargate (or EKS) — separate autoscaling services for `api` (stateless), `webhook-consumers`, and `sweeper/refund-worker`.
     - **Admission & Pre-filter / Micro-cache:** Amazon ElastiCache for Redis (waiting-room queue, rate limits, optional pooled stock pre-filter / read cache).
     - **Database:** Amazon Aurora PostgreSQL (Multi-AZ primary for strongly consistent writes + Read Replicas for catalog reads) behind **RDS Proxy** for connection pooling across API tasks.
     - **Messaging & Security/Observability:** Amazon SQS (standard/FIFO + DLQ for webhook & refund retries), AWS Secrets Manager + KMS, CloudWatch / OpenTelemetry tracing.
6. **Our Own Live-Drop KPI (Brief §3):**
   - **KPI:** **Zero Inventory Reconciliation Drift (`reconciliation_drift_offers = 0`)**
   - **Why it matters:** Under high concurrency, retries, partial rollbacks, expiry sweeps, and late webhooks, subtle bugs can cause denormalized counters (`offers.available/reserved/sold`) to diverge from ledger truth (`orders`, `units`, `player_offer_usage`) even before a `CHECK` constraint trips.
   - **Target:** `0` mismatched offers continuously (`100%` of live drops reconciled cleanly).
   - **How it is checked:** DropVault already implements single-snapshot `REPEATABLE READ READ ONLY` invariant verification (`computeOfferStockSnapshot` in `apps/api/src/services/invariants.ts`), exposed in the Back Office live stock view (`GET /api/admin/offers/:id/stock` → `"Reconciled"` vs `"Inventory drift detected"`) and asserted in every proof test via `GET /__test/invariants/:offerId`. In production, a scheduled monitor runs this check every 60s on all active drops, alerting on-call and auto-pausing any offer with non-zero drift.

---

### Part 3 — Failure-Modes Register (F1–F12)

Include a clean, scannable markdown table summarizing all 12 failure modes from the architecture grill session (`F1`–`F12`):
- **F1:** Buyer visibility on late-refunded gift / recipient hiding unconfirmed gifts (fixed via viewer-shaped `My purchases` DTO).
- **F2:** Wrong player consuming gift token (impossible — recipient check inside atomic `UPDATE ... WHERE`, proven by integration test).
- **F3:** Rightful recipient losing claim on StrictMode/login redirect (fixed via explicit "Open gift" button mutation, `?next=`, `409 ALREADY_CLAIMED`).
- **F4:** **Gift-hold griefing** (attacker reserves gifts for a victim to fill their limit for 7m at zero cost — **accepted & documented in v1**; pre-prod mitigations: per-buyer rate limits, max 1 active gift hold per buyer per offer, bot protection).
- **F5:** 20-conn pool under 500 parallel requests (bounded: 10s acquire timeout, `lock_timeout=3s`, `statement_timeout=5s` → `503 SERVER_BUSY`, proof tests assert zero 5xx).
- **F6:** Pool deadlock across outbound provider HTTP call + inbound webhook (prevented by invariant: no external I/O inside tx/pool checkout; signed checkout URL + post-commit refund worker).
- **F7:** Reverse-proxy connection cap (`nginx`) causing 502s under 500-way burst (removed nginx; API serves SPA; proof tests call `http://api:3000` directly).
- **F8:** First-time player 20 parallel requests racing on missing `player_offer_usage` row (safe via single-statement `INSERT ... ON CONFLICT DO UPDATE ... WHERE`).
- **F9:** Double-click on checkout causing `23505` 500 (fixed via `INSERT INTO payments ... ON CONFLICT (order_id) DO NOTHING` returning existing pay URL).
- **F10:** Double-click on reserve creating two holds (fixed via required `Idempotency-Key` UUID + `UNIQUE (buyer_id, idempotency_key)`).
- **F11:** Forced sweep joining stale in-flight tick or skipping locked row (fixed in `sweepNow()`: awaits in-flight tick, runs fresh pass with fresh `now` and `FOR UPDATE` without `SKIP LOCKED`).
- **F12:** Clock advance/reset during real traffic (contained & documented: single `now` per unit of work, wall-clock skew for webhook signatures, `WARN` log on advance/reset, run `verify.sh` outside live demos).
- Also add one brief note on **expired unclaimed gift links**: delivery-only event; ownership, stock, and recipient limit do not revert; no link re-send in v1 because raw tokens are not stored.

---

### Part 4 — Proposed Back-Office Capability: "Pause Drop" (Brief §2.6)

Clearly mark as **Proposed for v2 (design only, not implemented in v1 — no stubbed UI)**. Cover concisely:
1. **Why an operator needs it:** During a live drop, an operator may discover a mispriced SKU, an unexpected bot wave, or a payment-provider outage and need to stop new reservations immediately without deleting the drop or breaking players already in checkout.
2. **Schema & derived state:** Add nullable `paused_at timestamptz` (and optional `pause_reason text`) to `offers`. Update `deriveDropState`: `upcoming` → `ended` → **`paused`** (`paused_at IS NOT NULL`) → `sold_out` → `live`.
3. **Behavioral rules (protecting invariants & in-flight buyers):**
   - **New reservations:** Add `AND paused_at IS NULL` to the conditional `UPDATE offers` guard on reserve → returns `409 DROP_PAUSED`.
   - **In-flight reservations & webhooks:** Existing `reserved` orders are **not** cancelled — players already at checkout can still finish paying, webhooks still confirm or auto-refund normally, and unpaid holds still expire back to `available_count` via the sweeper.
   - **Unpausing:** `POST /api/admin/offers/:id/pause` (with `{ reason }`) and `POST /api/admin/offers/:id/unpause` are idempotent (`requireRole('admin')`), log structured audit events (`admin.offer_paused` / `admin.offer_unpaused`), and resume normal reservations immediately if `now < ends_at` and `available_count > 0`.

---

### Part 5 — AI Workflow (Brief §6.5)

Write an authentic, specific ~25–40 line section explaining:
1. **Tooling & setup:** Built using **Antigravity (Gemini)** (permitted alternative to Claude) with **`AGENTS.md`** as the single source of truth for invariants, lock order, config rules, and Definition of Done, plus **`CLAUDE.md`** pointing to `@AGENTS.md`. The verify skill lives in `.agents/skills/verify-dropvault/SKILL.md` (with `.claude/skills/verify-dropvault/SKILL.md` referencing it) and both delegate to `scripts/verify.sh` so the two entry points can never drift.
2. **How we directed the AI:**
   - **Plan → Grill → Stepwise Execution → Adversarial Review + Test Audit:** First resolved all 7 decisions, SQL schema, and deterministic test strategy in a written plan; stress-tested it with a dedicated failure-modes grill session (catching F1, F3, F9, F11 before writing code); executed in 9 scoped steps with small real commits; after major slices (Steps 3, 5, 7, 8), ran skeptical adversarial code reviews and test audits before moving on.
   - Every main prompt was logged verbatim in chronological order in `AI_LOG.md`.
3. **Concrete examples where the AI was wrong and how we caught & fixed them** (cite exact commits & files verified in `git log`):
   - **Example 1 — Non-atomic admin stock reconciliation (`36f1207`):** In Step 4, the AI implemented `GET /api/admin/offers/:id/stock` by querying `offers` counters in one query and running `checkOfferInvariants` in separate queries. Under concurrent reservations between queries, a healthy drop could falsely report `"Inventory drift detected"`. Caught during Step 5 adversarial review; fixed by combining both reads into one `REPEATABLE READ READ ONLY` transaction (`computeOfferStockSnapshot` in `apps/api/src/services/invariants.ts`).
   - **Example 2 — Portal-less date-time popover clipped by Mantine `Card` (`98f6d12`):** In Step 7, the AI set `withinPortal={false}` on `DateTimeRangeFilter` so Testing Library queries could find the popover inside the local DOM subtree. Because Mantine's `Card` (`DvCard`) sets `overflow: hidden`, the dropdown was silently clipped in real browsers while all jsdom unit tests passed. Caught during Step 7 adversarial review; fixed with `withinPortal={true}` and a DOM containment regression test asserting the popover mounts outside the `Card`.
   - *(Optional brief 3rd bullet)* **Fallback 2s polling of 10k serials (`cd34134`):** In Step 8, `AdminLiveStockPage` reused `useOfferQuery` (2s poll) just to fetch static offer metadata when deep-linked, polling up to 10,000 `units` rows every 2s alongside `/stock`. Caught in Step 8 adversarial review and fixed via `{ refetchInterval: false }`.

---

## 3. Sync `AGENTS.md` and `AI_LOG.md`

1. **`AGENTS.md` §2 (Repo Map):** Add two one-line bullets in their natural spot:
   - `DECISIONS.md` — Architecture decisions, Engineering KPIs, scale design, failure modes, and AI workflow.
   - `scripts/verify.sh` — Runs the proof-test container and prints the KPI report.
   Do not alter any invariants or rules in `AGENTS.md`.
2. **`AI_LOG.md`:**
   - Append this Step 9 prompt **verbatim** at the end under a new conversation/step heading consistent with the existing format.
   - Do **not** rewrite or delete existing entries. (If you notice any formatting oddity or stray prompt line such as line 131, mention it in your final report for the user to decide rather than silently mutating history.)

---

## 4. Clean-Room & Full Submission Verification (Run All, Report Real Output)

Run every check below and report the **actual observed output** (including exact wall-clock build time and proof-test report table):

### A. Static & Unit/Integration Gate
```bash
pnpm typecheck
pnpm build
pnpm test
pnpm format:check
```

### B. Clean-Machine 2-Command Setup & Cold Build Timing (Target: < 10 min)
```bash
docker compose down -v
rm -f .env
time (./scripts/bootstrap.sh && docker compose up --build -d --wait)
curl -fsS http://localhost:8080/api/health
curl -fsS http://localhost:4000/health
```
- Confirm `.env` exists with `600` permissions and `git status --porcelain` does **not** show `.env`.
- Confirm `GET /api/health` returns `200` with `"status":"ok"`, `"db":"up"`, `"clockOffsetMs":0`.

### C. Proof Tests & Determinism
```bash
./scripts/verify.sh
./scripts/verify.sh
curl -fsS http://localhost:8080/api/health
PROOF_REPEAT=5 ./scripts/verify.sh
curl -fsS http://localhost:8080/api/health
```
- All 4 KPIs (`1`, `2a`, `2b`, `3`, `4` + `00-smoke`) must pass on both consecutive runs and across `PROOF_REPEAT=5`.
- `clockOffsetMs` must be `0` after every run.

### D. Quick End-to-End Smoke Checks (API + Logs + Auth Boundary)
Verify against the running stack (`http://localhost:8080`):
1. `GET /api/games` returns 3 games + `Cache-Control: public, max-age=300`.
2. `GET /api/offers` returns `total: 150` seeded offers.
3. Log in as `player1` → `GET /api/admin/orders` returns `403` (`FORBIDDEN`).
4. Log in as `admin` → `GET /api/admin/orders` returns `200`; `GET /api/admin/offers/<id>/stock` returns `reconcile.ok: true`.
5. `GET /gift/dummy-token` returns `200` HTML with `Referrer-Policy: no-referrer` and `Cache-Control: no-cache`.

### E. Deliverables & Repo Hygiene Check
```bash
git status --porcelain
git grep -n -I -E '[0-9a-f]{64}' -- . ':!pnpm-lock.yaml' || echo "no 64-hex secrets committed"
```
Confirm all Brief §6 deliverables exist and are non-empty:
- `README.md`, `DECISIONS.md`, `AI_LOG.md`, `CLAUDE.md`, `AGENTS.md`
- `.agents/skills/verify-dropvault/SKILL.md`, `.claude/skills/verify-dropvault/SKILL.md`
- `scripts/bootstrap.sh`, `scripts/verify.sh`, `Dockerfile`, `compose.yaml`, `.env.example`

---

## 5. Commits (Conventional Messages, No Squash, No Push)

1. `docs: complete submission README and sync AGENTS repo map`
2. `docs: add DECISIONS.md with architecture decisions, KPIs, scale design, and AI workflow`
3. `docs(ai-log): append step 9 prompt`

---

## 6. Final Report Format

1. **Files created/modified**, with brief summary of each.
2. **Commands run & measured outputs:**
   - Static checks (`typecheck`, `build`, `test`, `format:check`).
   - Measured cold build + startup time (`< 10 min`).
   - Exact `./scripts/verify.sh` proof report table (run 1, run 2, and `PROOF_REPEAT=5`) + post-run `clockOffsetMs`.
   - Smoke & repo-hygiene results.
3. **Manual UI walkthrough reminder** (the 3-minute live browser sanity check for the user: keyboard `SerialPicker`, `DateTimeRangeFilter`, slow checkout webhook wait, gift claim via `docker compose logs api | grep gift.link_issued`, and Back Office live stock + webhook history).
4. **Any anomalies or open items** noticed (e.g., `AI_LOG.md` line 131 if untouched).
````


### Prompt 2
`/test-audit validate the implementation`

### Prompt 3
`/goal` 
Address proposed fixes and add missing test cases

After each fix and a new test case run `/test-audit` to make sure no new issue comes up.


## Conversation: Final Pre-Submission Validation Fixes

### Prompt 1
````
/goal 
Address the final pre-submission validation findings (1 blocker + easy low-risk fixes + high-value test hardening) in `/Users/admin/Projects/DropVault`. Keep diffs minimal and scoped, and preserve all `AGENTS.md` invariants.

## 1. Blocker (Clean-Machine Setup)

1. **`compose.yaml` (lines 57–60, 77–79) — Prevent Docker Hub pull failure on clean machines:**
   - Currently only `api` declares `build: .` for `image: dropvault:local`. Neither `payments-mock` nor `proof-tests` has `build: .`, so on a clean machine without a prebuilt `dropvault:local` image, `docker compose up --build` (or `docker compose --profile test run --rm --build proof-tests`) can attempt to pull `docker.io/library/dropvault:local` and fail with `pull access denied`.
   - **Fix:** Add `build: .` alongside `image: dropvault:local` to both `payments-mock` and `proof-tests` (BuildKit deduplicates the shared build context/cache).

## 2. Backend, Security & Scripts (Easy Fixes)

2. **`apps/api/src/http/server.ts` (lines 64–96) — Fix uncommitted `serializers.req` access-log regression:**
   - The new `serializers.req` copies `out.headers = raw.headers` whenever `raw.headers !== undefined`. Because every real `FastifyRequest` has `.headers`, every incoming HTTP access log now dumps ALL headers (including unredacted `referer` that can carry `/gift/<token>` and `x-signature`), while dropping `remoteAddress` (`raw.ip`) and `remotePort` (`raw.socket?.remotePort`).
   - **Fix:**
     - Add `'req.headers.referer'` to `redact`.
     - In `serializers.req(req)`:
       - For synthetic manual log objects (where `raw.method === undefined && raw.url === undefined`, e.g., `req.log.info({ req: { headers: req.headers } })`), return `{ headers: raw.headers }` so existing redaction tests keep working.
       - For real HTTP request objects, omit `headers` (matching Fastify's default `asReqValue`), scrub `url: scrubGiftUrl(raw.url)`, and restore `remoteAddress: raw.ip ?? raw.remoteAddress` and `remotePort: raw.socket?.remotePort ?? raw.remotePort`.
     - Add a regression test in `apps/api/test/health.test.ts` verifying that a real HTTP request with `Referer: http://localhost:8080/gift/<secret>` and `x-signature: t=1,v1=abc` does NOT dump `req.headers` or leak the gift token into access logs.

3. **`apps/api/src/routes/webhooks.ts` (lines 380–390) — Gate raw gift `claimUrl` log on non-production:**
   - Only include `claimUrl` in the `gift.link_issued` log payload when `config.APP_ENV !== 'production'`. In `production`, log `{ event: 'gift.link_issued', orderId, recipient }` without `claimUrl`. Add a test covering this in `apps/api/test/webhooks-refunds.int.test.ts` (or a unit test) and note it in `DECISIONS.md` Security KPI.

4. **`apps/api/src/jobs/sweeper.ts` (lines 61–88, 143–151) — Add `stopping` flag for fast `SIGTERM` shutdown:**
   - Mirror `RefundWorker`: track `private stopping = false`, set `this.stopping = false` in `start()`, set `this.stopping = true` in `stop()`, and `if (this.stopping) break;` inside the candidate order loop so shutdown does not block on up to 200 sequential transactions.

5. **`scripts/bootstrap.sh` (top of file) & `.env.example`:**
   - Add `REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"` and `cd "$REPO_ROOT"` at the top of `scripts/bootstrap.sh` (matching `scripts/verify.sh`) so it works when invoked from outside repo root.
   - Add `DB_POOL_MAX=20` (with a short comment) to `.env.example` so every Zod-validated env var in `apps/api/src/config.ts` is documented per `AGENTS.md` §6.

## 3. Frontend UX & Edge Cases (Easy Fixes)

6. **`apps/web/src/pages/MyPurchasesPage.tsx` (line 112):** Guard the empty-state card with `ordersQuery.data && filteredItems.length === 0` so fetch errors do not simultaneously show `"No orders in this view"` under `<DvAlert />`.
7. **`apps/web/src/components/ui/DvCountdown.tsx` (lines 38–62):** Store `onElapsed` in a ref (`onElapsedRef.current = onElapsed`) and call `onElapsedRef.current?.()` inside the timer effect to prevent stale closures.
8. **`apps/web/src/pages/OrderDetailPage.tsx` (lines 361–363):** Change `"No receipt was issued and your purchase limit was not consumed."` to `"No receipt was issued and no purchase limit was consumed."` so wording is accurate for gifted orders too.
9. **`apps/web/src/components/ui/AppShellLayout.tsx` (lines 113–116):** When `location.pathname === '/login'`, keep `location.pathname + location.search` on the header `Sign in` link instead of nesting `/login?next=%2Flogin...`.

## 4. Claude Code Deliverables & Docs (Easy Fixes)

10. **Make `.claude/skills/verify-dropvault/SKILL.md` self-contained for Claude Code:**
    - Copy the full `description` frontmatter and 4 concise verification steps from `.agents/skills/verify-dropvault/SKILL.md` directly into `.claude/skills/verify-dropvault/SKILL.md` (with a 1-line note that it mirrors `.agents/skills/verify-dropvault/SKILL.md` and both invoke `./scripts/verify.sh`), so Claude Code doesn't need an extra read into `.agents/`.
    - Mention `scripts/verify.sh`'s `EXIT`/`INT`/`TERM` clock-reset trap in both skill files and in `README.md` (line 102).
    - Update `AGENTS.md` §11 (lines 93–95) to mention both `.agents/skills/verify-dropvault/SKILL.md` and `.claude/skills/verify-dropvault/SKILL.md`, and add `pnpm build` to `AGENTS.md` §9 Definition of Done (line 84).
11. **`AI_LOG.md` (lines 130–131):** Remove the stray clipboard token `[REDACTED]` under `### Prompt 24`.

## 5. High-Value Test Hardening (Easy Fixes)

12. **`apps/web/test/date-time-range-filter.test.tsx` (lines 137–144):** Assert the displayed/emitted timestamp actually shifts by `+1m` (`+60_000ms`) and `-1m` when clicking `Increase minute` / `Decrease minute` (currently clicks then hits `Escape` with no assertion).
13. **Add 3 missing concurrency integration tests:**
    - `apps/api/test/orders-gifts-admin-testcontrols.int.test.ts`:
      - Concurrent double-claim: `Promise.all` of 2 `POST /api/gifts/claim` calls with the same token as recipient → `[200, 409]` (`ALREADY_CLAIMED`).
      - Parallel multi-buyer gift reserves targeting the same recipient against `perPlayerLimit: 2` → 2 wins, remainder `409 LIMIT_EXCEEDED`.
    - `apps/api/test/inventory-reserve-checkout.int.test.ts`:
      - 20 concurrent numbered `"any available"` (`{ quantity: 1 }`) reserves on a 5-unit drop → 5 distinct serials + 15 `409 SOLD_OUT`, `0` 5xx.
      - Parallel overlapping reversed-order multi-serial reserves (`serials: [1, 2]` vs `serials: [2, 1]`) → 1 winner, 1 `409 SERIAL_TAKEN`, `0` 5xx (verifying deadlock-free ascending lock order).
14. **Proof test & test-hygiene hardening:**
    - `tests/proof/03-webhook-correctness.proof.ts`: Add a `tamperSignature: true` delivery *before* `dup-pair` asserting `401 UNAUTHORIZED` (proving a tampered webhook cannot confirm a *pending* payment), followed by `d0`/`d1` yielding `[APPLIED, DUPLICATE]`.
    - `tests/proof/04-expiry.proof.ts` (lines 256–259): Do not throw from `expect(reset.offsetMs).toBe(0)` inside `finally` (which can mask primary errors); call `resetClock()` safely in `finally` and assert `offsetMs === 0` in the happy path and `afterAll`.
    - `apps/web/test/admin-live-stock.test.tsx` (lines 330–572): Call `qc.clear()` and `unmount()` in `finally` before `vi.useRealTimers()` in all 4 fake-timer polling tests.
    - `apps/api/test/inventory-reserve-checkout.int.test.ts:763-771` & `apps/api/test/orders-gifts-admin-testcontrols.int.test.ts:558-563, 721-726, 793-798, 821-826`: Assert `statusCode === 200` and expected `WebhookAckResponse.parse(...).result` on intermediate setup webhook calls.
    - `apps/api/test/admin-offers.int.test.ts` (lines 491–497): Drop the brittle `expect(connectSpy).toHaveBeenCalledTimes(2)` assertion (keep `snapshotTxCount === 1`, `concurrentMutationRan === true`, and pre/post payload assertions).
    - Add a compact anonymous `401` matrix (`/api/orders/:id/checkout`, `/api/orders`, `/api/orders/:id`, `/api/receipts/:id`, `/api/gifts/claim`, `/api/admin/orders`), checkout invalid/unknown UUID `400/404`, and signed schema-invalid webhook `400 VALIDATION_FAILED` (`0` DB writes), plus extract a shared `apps/api/test/helpers/db-env.ts` so all 11 DB-gated test files consistently warn locally when `DATABASE_URL` is unset and throw when `CI=true || REQUIRE_DB=true`.

## 6. Final Verification & Clean Commit

15. Run:
    - `pnpm typecheck && pnpm build && pnpm test && pnpm format:check`
    - Rebuild and restart the Compose stack so the running containers include all fixes: `docker compose up --build -d --wait`
    - Run `./scripts/verify.sh` (and confirm `clockOffsetMs: 0` on `http://localhost:8080/api/health`).
    - Commit the existing uncommitted changes and these fixes in clean, scoped conventional commits (do not squash; do not push unless asked).

When you finish implementation, validate it with using /test-audit
````

### Prompt 2
`/test-audit` the implementation

### Prompt 3
are these risks new? Were they existed before updated made in this conversation?

### Prompt 4
Append the AI_LOG.md file following its template with prompts from this conversation. Take care of security

