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
