# AGENTS.md — DropVault

## 1. What DropVault Is

DropVault is a limited-drop store for in-game offers. It supports pooled and numbered (serial) stock, short-lived reservations with expiry, purchases confirmed only by a signed payment webhook, gift links with claim expiry, and a back office. PostgreSQL is the single source of truth.

## 2. Repo Map

- `AGENTS.md` — Main agent instructions (this file).
- `CLAUDE.md` — Pointer to `AGENTS.md`.
- `AI_LOG.md` — Verbatim log of main prompts in chronological order.
- `DECISIONS.md` — Architecture decisions, Engineering KPIs, scale design, failure modes, and AI workflow.
- `README.md` — Quick start and local dev instructions.
- `.env.example` — Committed env template with placeholders only.
- `Dockerfile` — Single multi-stage image for `api`, `payments-mock`, and `proof-tests`.
- `compose.yaml` — Postgres 16, `api`, `payments-mock`, and `proof-tests` (`test` profile).
- `scripts/bootstrap.sh` — Generates `.env` with independent random secrets.
- `scripts/verify.sh` — Runs the proof-test container and prints the KPI report.
- `.vscode/launch.json` — Debug configs for API, mock, attach `:9229`, and proof tests.
- `db/migrations/` — Plain SQL migrations applied by `apps/api` at boot.
- `packages/shared/` — `@dropvault/shared`: zod schemas and error codes.
- `apps/api/` — `@dropvault/api`: Fastify API, `pg` pool, migration runner, SPA static host.
- `apps/payments-mock/` — `@dropvault/payments-mock`: Mock payment provider service.
- `apps/web/` — `@dropvault/web`: React 19 + Vite + TypeScript frontend.
- `tests/proof/` — `@dropvault/proof-tests`: Sequential black-box HTTP proof tests.

## 3. Commands

- Setup & run stack: `./scripts/bootstrap.sh && docker compose up --build`
- Host dev: `docker compose up -d postgres && pnpm dev` (API `:3000`, mock `:4000`, web `:5173`)
- Typecheck: `pnpm typecheck`
- Unit/integration tests: `pnpm test`
- Format check: `pnpm format:check`
- Proof tests (in compose): `docker compose --profile test run --rm proof-tests`
- Verify (proof tests + report): `./scripts/verify.sh`
- Re-seed: `docker compose exec api node apps/api/dist/seed.js --reset` (host: `pnpm seed -- --reset`)
- Service logs: `docker compose logs -f api`

## 4. Non-Negotiable Invariants

- A unit is never sold twice; stock never goes below zero. DB `CHECK` constraints are the backstop, never the only guard.
- Every state change is **one conditional `UPDATE`/upsert guarded by the expected from-state**, in a short READ COMMITTED transaction. No read-then-write in application code for inventory, limits, orders or payments.
- **Global lock order:** `payment → order → usage → units → offer`. Numbered serials are locked in ascending serial order.
- **No external I/O (HTTP, provider calls, logging of gift links) while holding a pooled connection or inside a transaction.** Side effects run after commit.
- **Time comes only from `Clock`**, read **once per unit of work** and passed into SQL as a parameter. Never use SQL `now()` or `Date.now()` in domain code. Webhook signature skew uses real wall-clock time.
- A purchase is confirmed **only** by a verified webhook, never by a browser redirect.
- Authorization is enforced on the server. A player never reads another player's data; unauthorized resources return 404.
- Postgres is the only store. No cache in front of anything that decides a sale.

## 5. Error & Logging Contract

- All HTTP errors return `{ code, message, requestId }` (`ErrorBody`).
- Map `pg` lock timeout (`55P03`), statement timeout (`57014`), and pool acquire timeout to `503 SERVER_BUSY` with `Retry-After: 1`.
- Use `pino` with request ID correlation (`x-request-id` echoed on every response).
- Log every state transition with `{ orderId, paymentId, offerId, from, to }`.
- Never log secrets, credentials, or session tokens.

## 6. Config

- Validate all environment variables at startup with strict `zod` schemas; exit non-zero naming each invalid key without printing secret values.
- Add every new env var to both the app's `zod` schema and `.env.example` (placeholder only) in the same change.
- Never hard-code URLs, credentials, or environment-specific values.

## 7. Testing Rules

- Never weaken, skip, or delete an assertion to make a test pass.
- Proof tests are black-box HTTP tests against the running stack, create their own drops and players, and run sequentially (`fileParallelism: false`).
- The four proof tests are the definition of correct:
  1. No oversell on pooled stock under high concurrency.
  2. One winner per numbered serial + per-player purchase limit enforced.
  3. Webhook exactly-once confirmation and idempotent replay/late-webhook handling.
  4. Reservation/gift expiry verified with the controlled clock.

## 8. Working Agreement

- Keep diffs small and scoped to the current step.
- Plan first before changing DB schemas, public API contracts, state machines, auth boundaries, or concurrency logic.
- Stop and escalate after two failed attempts at fixing the same issue.
- Write high-signal comments explaining _why_, never narrating _what_.
- Maintain real git commit history with conventional commit messages; never squash.

## 9. Definition of Done

- `pnpm typecheck && pnpm build && pnpm test && pnpm format:check` passes.
- The full stack starts cleanly with `./scripts/bootstrap.sh && docker compose up --build`.
- All proof tests pass against the running stack.
- Docs (`README.md` / `DECISIONS.md`) are updated when behaviour changes.

## 10. AI Log

- Append every main prompt word for word to `AI_LOG.md`, in chronological order.

## 11. Verify Skill

- `.agents/skills/verify-dropvault/SKILL.md` and its Claude Code mirror `.claude/skills/verify-dropvault/SKILL.md` run `./scripts/verify.sh` (the proof tests) and print the report.
