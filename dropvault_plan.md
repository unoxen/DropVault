# DropVault — Section 4 Decisions, Core Data Model, Proof-Test Strategy

**Goal:** choose all 7 Section 4 decisions with PostgreSQL as the only store and no cache layer, define the schema those decisions need, and show how the 4 proof tests run deterministically against the running `docker compose` stack. Stack: React + TS, Node + TS, built so it is easy to debug.

The decisions below are worded so they can go into `DECISIONS.md` almost as-is.

## User Review Required

> [!IMPORTANT]
> **Core idea of the design.** Every state change is **one conditional `UPDATE` guarded by the expected from-state**, run in one short Postgres transaction under READ COMMITTED. DB `CHECK` constraints are the last line of defence. No Redis, no queue, no SERIALIZABLE retries. Everything below follows from this rule.

> [!WARNING]
> **Brief compliance risk.** The brief says Claude Code must be the main development tool, and you must submit `CLAUDE.md`, `AI_LOG.md` (prompts word for word) and a real commit history. This session runs in Antigravity, not Claude Code. Decide whether implementation happens in Claude Code, and how you log prompts, before any code is committed.

## Open Questions

1. **Late payment (D5):** I recommend **always auto-refund** when the reservation is no longer active. The alternative is trying to re-acquire stock first. That is better UX but needs more code (limit re-check, serial choice) and raises a fairness issue.
2. **Test clock (D3 / tests):** advancing the clock affects the **whole running API** (monotonic offset, test-mode only). After `verify` runs, seeded demo drops open about 7 minutes "earlier". Is that acceptable? The alternative is a sweep with an `asOf` parameter scoped to the test's offer. It isolates better but is a weaker version of "controlled clock".
3. **Base UI library:** I recommend Mantine with a custom theme. It already has MultiSelect, RangeSlider, Popover, Table and a calendar for the date-time range part. Radix primitives with hand-written CSS is the alternative.
4. **Gift link delivery:** I recommend Mailpit (one extra container, easy to demo). The alternative is a log line only. I also recommend that the recipient must be logged in to claim.
5. **"Sold out" meaning:** I propose `available = 0` (nothing reservable right now). It can flip back to `live` when reservations expire.

---

## 1. The 7 Decisions

### D1 — Inventory model: **mix**

| | Pooled | Numbered |
|---|---|---|
| Source of truth | Counter columns on `offers` (`available/reserved/sold`) | One row per unit in `units (offer_id, serial)` with status |
| Who holds what | `orders` = reservation ledger (quantity, expires_at, status) | `units.order_id` → `orders` |
| Read model | same counters | same counters, updated in the **same transaction** as `units` |

- **Considered:** counter only (can't track serials); row per unit for pooled (5,000 rows for no gain, and you need `SKIP LOCKED` picking); a pure ledger with `SUM()` (slow reads and it needs a lock anyway).
- **Choice:** numbered stock needs per-unit identity. Pooled stock only needs a number. Both kinds keep the same counter triple, so stock reads, the back-office live view and the DB invariant `CHECK (available + reserved + sold = total_stock)` are the same for both.
- **Trade-off:** the pooled counter row is a **hot row** because all reservations serialize on it. Lock hold time is one short transaction (~1–2 ms), roughly 500–1,000 reserves/s per drop. For numbered stock, losers fail at the `units` step and never touch the counter, so only winners contend there.

### D2 — Concurrency control: **atomic conditional updates (implicit row locks), READ COMMITTED**

- **Pooled:** `UPDATE offers SET available=available-$q, reserved=reserved+$q WHERE id=$1 AND available >= $q AND opens_at <= $now AND $now < ends_at`. Zero rows means SOLD_OUT / NOT_LIVE. Postgres re-checks the `WHERE` on the new row version after a lock wait, so a stale read can never oversell.
- **Numbered:** `SELECT … WHERE serial = ANY($s) AND status='available' ORDER BY serial FOR UPDATE`. Locking in sorted order prevents deadlocks. Fewer rows than requested means SERIAL_TAKEN and a rollback (all-or-nothing). "Any available" uses `ORDER BY serial LIMIT $q FOR UPDATE SKIP LOCKED`.
- **Per-player limit:** a `player_offer_usage(offer_id, player_id, held, purchased)` row is upserted, then `UPDATE … SET held = held+$q WHERE held + purchased + $q <= offers.per_player_limit`. Parallel requests from one player serialize on **their own row**, so other players are unaffected. The limit is charged to the **recipient** (gifts).
- **Global lock order** (every code path): `payment → order → usage → units → offer`. No external I/O inside a transaction.
- **Considered:** SERIALIZABLE (gives 40001 storms under 500-way contention and needs retry loops); optimistic versioning (same retry problem on a hot row); Redis Lua (second source of truth, ruled out); queue (adds latency and infrastructure).
- **Trade-off:** correctness depends on writing SQL with discipline (from-state guards). The DB `CHECK`s catch any mistake as an error instead of an oversell. `SKIP LOCKED` "any available" can return a false SOLD_OUT while another transaction that will roll back holds a lock. That is acceptable: the client may retry.

### D3 — Reservation state & expiry: **Postgres ledger + scheduled sweeper + expiry check on write**

- The state lives in `orders` (`status='reserved'`, `expires_at = clock.now() + RESERVATION_TTL` with a default of 420 s, set from config). There is no extend endpoint, and `expires_at` is never updated.
- **Sweeper:** runs inside the API process every 1 s. It selects due rows with `FOR UPDATE SKIP LOCKED LIMIT 200` and calls `releaseOrder()`, which is a from-state-guarded transition shared with the "payment failed" path. It is single-flight in-process and safe if the API has several replicas.
- **Expiry check on write:** confirmation and checkout require `status='reserved' AND expires_at > $now`, so **correctness never depends on when the sweeper runs**. The sweeper only decides how quickly units come back (≤ 1 s late).
- **Clock:** an injected `Clock` interface. All time comparisons pass `$now` from the app; SQL `now()` is never used for business logic. This is what makes the expiry test controllable.
- **Considered:** TTL store (Redis, ruled out); expiry only on read (units stay locked until someone reads); delayed queue (adds infrastructure).
- **Trade-off:** up to 1 s of "phantom reserved" stock after expiry, plus sweeper load at scale (indexed partial scan).

### D4 — Webhook handling: **signature → append-only log → payment state machine under row lock**

1. Verify an HMAC-SHA256 over the **raw body**: `X-Signature: t=<unix>,v1=<hex>`, compared with `timingSafeEqual`, and wall-clock skew ≤ 5 min (real time, not the test clock). If it fails: `401`, a log line, **no DB write**.
2. Write every valid delivery to `webhook_events` (feeds the admin webhook history). It stores `provider_event_id`, type, payload, received_at and `result`.
3. `SELECT … FROM payments WHERE id=$1 FOR UPDATE`, then apply the transition. Every event is acknowledged with `200`, including duplicates and stale events, so the provider stops retrying.

```mermaid
stateDiagram-v2
    [*] --> pending: checkout
    pending --> succeeded: succeeded and order still reserved, not expired → order confirmed
    pending --> refund_pending: succeeded but order expired or failed (late)
    pending --> failed: failed → order released now
    failed --> refund_pending: late succeeded (success dominates)
    refund_pending --> refunded: refund job, provider refund API (idempotency key = payment id)
    succeeded --> succeeded: dup succeeded or late failed → ignored
```

- **Idempotency:** two layers. (a) `provider_event_id` labels exact redeliveries as `duplicate`. (b) The **state machine is the real idempotency**: every transition is a conditional `UPDATE … WHERE status = <from>`, so parallel duplicates cannot both apply.
- **Ordering:** arrival order is never trusted. Terminal `succeeded` absorbs `failed`. `succeeded` is accepted after `failed` because captured money is a fact we must account for.
- **Trade-off:** no event sequencing, which a richer provider (partial captures, disputes) would need. Out of scope here.

### D5 — Late payment (succeeded 30 s after expiry, unit already resold): **never oversell, auto-refund**

- In the webhook transaction the order is no longer `reserved`/unexpired, so `payment → refund_pending`. The order stays `expired`. No units move.
- After commit, the background job (same loop as the sweeper) calls the mock provider's `POST /refunds` with idempotency key = payment id and retries until it gets `refunded`.
- **Player:** My purchases shows the row as *"Payment arrived after your reservation expired — refunded"*. There is no receipt and it does not count toward the limit. **Operator:** the orders list shows `refunded (late)` with the full webhook history.
- **Considered:** honour by overselling (forbidden); re-acquire if stock is left (more code, and it skips players waiting for stock); manual operator decision (slow, money stays in limbo).
- **Trade-off:** a player who paid a few seconds late loses the item even when stock remains. A later improvement could be a 30 s grace hold after `expires_at`, during which checkout is closed but in-flight payments can land.

### D6 — Caching: **no server cache in v1**

| What | Where | TTL / invalidation |
|---|---|---|
| Hashed JS/CSS bundles | browser, via nginx headers | `immutable, max-age=1y`; `index.html` is `no-cache` |
| Games and categories list | HTTP `Cache-Control` | `max-age=300`, invalidated by deploy |
| Catalog and stock display | browser (TanStack Query) | `staleTime` 5 s for catalog; offer stock polled every 2 s |
| **Never cached** | — | reserve/checkout responses; any stock value used to decide a sale; orders, payments, My purchases, receipts, gift claims, admin; all authenticated responses (`Cache-Control: no-store`) |

- **Later (written, not built):** a 1–2 s CDN micro-cache for anonymous catalog/stock pages, keyed by the normalized query string and invalidated by TTL only, because stock changes too fast for event-based invalidation. The displayed stock may be slightly stale; the reserve path always goes to Postgres.
- **Trade-off:** at drop opening, every catalog poll hits Postgres. That is the first thing to break at scale (see the Scale write-up), and it is exactly where the micro-cache would go.

### D7 — Data store & guarantees: **single PostgreSQL 16 primary**

The design relies on:
- **ACID transactions**, `synchronous_commit=on`.
- **READ COMMITTED + row locks + re-checking `WHERE` after a lock wait** (EvalPlanQual) for single-row conditional updates.
- **`FOR UPDATE [SKIP LOCKED]`** with ordered locking.
- **Constraints as invariants:** `CHECK` on counters (≥ 0, sum = total), `PK(offer_id, serial)`, `UNIQUE(payments.order_id)`, `UNIQUE(receipt_id)`, `CHECK(held ≥ 0)`.
- **Read-your-writes:** no read replicas, because replica lag would break My purchases and stock after reserve.

Sessions also live in Postgres. **Considered:** Postgres + Redis (two stores to keep consistent); SERIALIZABLE (see D2). **Trade-off:** one primary is a vertical ceiling and a single point of failure. That is fine for v1 and is discussed in the Scale write-up (RDS/Aurora, virtual queue in front).

---

## 2. Core Data Model

```mermaid
erDiagram
    users ||--o{ sessions : has
    games ||--o{ offers : has
    offers ||--o{ units : "numbered only"
    offers ||--o{ orders : "reservation ledger"
    users ||--o{ orders : "buyer / recipient"
    orders ||--o| payments : "one attempt"
    payments ||--o{ webhook_events : history
    orders ||--o| gift_claims : "if gift"
    offers ||--o{ player_offer_usage : limit
```

```sql
-- db/migrations/0001_init.sql  (dbmate)
CREATE TYPE user_role    AS ENUM ('player','admin');
CREATE TYPE category     AS ENUM ('currency_pack','skin','bundle','battle_pass');
CREATE TYPE stock_type   AS ENUM ('pooled','numbered');
CREATE TYPE unit_status  AS ENUM ('available','reserved','sold');
CREATE TYPE order_status AS ENUM ('reserved','confirmed','expired','payment_failed');
CREATE TYPE pay_status   AS ENUM ('pending','succeeded','failed','refund_pending','refunded');

CREATE TABLE users (
  id uuid PRIMARY KEY, username text UNIQUE NOT NULL, display_name text NOT NULL,
  password_hash text NOT NULL,              -- node:crypto scrypt, no native deps
  role user_role NOT NULL DEFAULT 'player');

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,             -- sha256 of 32-byte random cookie value
  user_id uuid NOT NULL REFERENCES users, expires_at timestamptz NOT NULL);

CREATE TABLE games (id uuid PRIMARY KEY, slug text UNIQUE NOT NULL, name text NOT NULL);

CREATE TABLE offers (
  id uuid PRIMARY KEY, game_id uuid NOT NULL REFERENCES games,
  title text NOT NULL, description text NOT NULL DEFAULT '',
  category category NOT NULL, price_cents int NOT NULL CHECK (price_cents > 0),
  stock_type stock_type NOT NULL, total_stock int NOT NULL CHECK (total_stock > 0),
  available_count int NOT NULL CHECK (available_count >= 0),
  reserved_count  int NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  sold_count      int NOT NULL DEFAULT 0 CHECK (sold_count >= 0),
  per_player_limit int NOT NULL CHECK (per_player_limit >= 1),
  opens_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  CHECK (available_count + reserved_count + sold_count = total_stock),
  CHECK (ends_at > opens_at));
CREATE INDEX ON offers (opens_at); CREATE INDEX ON offers (game_id, category);

CREATE TABLE units (                        -- numbered stock only
  offer_id uuid NOT NULL REFERENCES offers, serial int NOT NULL CHECK (serial >= 1),
  status unit_status NOT NULL DEFAULT 'available', order_id uuid,
  PRIMARY KEY (offer_id, serial),
  CHECK ((status = 'available') = (order_id IS NULL)));
CREATE INDEX ON units (order_id) WHERE order_id IS NOT NULL;

CREATE TABLE orders (                       -- = reservation ledger
  id uuid PRIMARY KEY, offer_id uuid NOT NULL REFERENCES offers,
  buyer_id uuid NOT NULL REFERENCES users, recipient_id uuid NOT NULL REFERENCES users,
  quantity int NOT NULL CHECK (quantity >= 1), serials int[],   -- immutable snapshot for history
  amount_cents int NOT NULL, status order_status NOT NULL DEFAULT 'reserved',
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  receipt_id text UNIQUE,                   -- 'rcpt_' + base64url(16 random bytes), set on confirm
  CHECK ((status = 'confirmed') = (receipt_id IS NOT NULL)));
CREATE INDEX orders_due ON orders (expires_at) WHERE status = 'reserved';
CREATE INDEX ON orders (recipient_id, created_at DESC);

CREATE TABLE player_offer_usage (
  offer_id uuid REFERENCES offers, player_id uuid REFERENCES users,
  held int NOT NULL DEFAULT 0 CHECK (held >= 0),
  purchased int NOT NULL DEFAULT 0 CHECK (purchased >= 0),
  PRIMARY KEY (offer_id, player_id));

CREATE TABLE payments (
  id uuid PRIMARY KEY,                      -- also the provider-side reference
  order_id uuid UNIQUE NOT NULL REFERENCES orders,
  amount_cents int NOT NULL, status pay_status NOT NULL DEFAULT 'pending',
  refund_ref text, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL);

CREATE TABLE webhook_events (
  id bigserial PRIMARY KEY, payment_id uuid REFERENCES payments,
  provider_event_id text NOT NULL, event_type text NOT NULL, payload jsonb NOT NULL,
  received_at timestamptz NOT NULL,
  result text NOT NULL);                    -- applied | duplicate | ignored_stale | late_refund | unknown_payment
CREATE INDEX ON webhook_events (payment_id, received_at);

CREATE TABLE gift_claims (
  token_hash bytea PRIMARY KEY,             -- sha256 of 32-byte token; raw token only in the link
  order_id uuid UNIQUE NOT NULL REFERENCES orders,
  expires_at timestamptz NOT NULL, claimed_at timestamptz);
```

**Drop state** is derived at read time, never stored: `upcoming` if `$now < opens_at`, `ended` if `$now >= ends_at`, `sold_out` if `available_count = 0`, else `live`.

**Transitions** (each one is a from-state-guarded `UPDATE` inside one transaction):

| Operation | Rows touched, in lock order |
|---|---|
| reserve | INSERT order → usage `held+=q` (guard: limit) → units `available→reserved` (numbered) → offer `available−=q, reserved+=q` (guard: stock, live) |
| confirm (webhook succeeded) | payment `pending/failed→succeeded` → order `reserved→confirmed` (guard: `expires_at > $now`) → usage `held→purchased` → units `reserved→sold` → offer `reserved→sold` |
| release (expiry / failed) | order `reserved→expired/payment_failed` → usage `held−=q` → units `reserved→available` → offer `reserved→available` |

---

## 3. Running the 4 Proof Tests Deterministically Against the Running Stack

**Approach:** black-box tests over HTTP (Vitest + undici), run against the live compose stack. They run inside a container, so the host only needs Docker:

```bash
docker compose --profile test run --rm proof-tests     # what the verify skill runs
```

| Source of non-determinism | How it is removed |
|---|---|
| Shared or seed data | Each test **creates its own drop** through the admin API (unique title per run id) and its own **ephemeral players** (`POST /__test/players {count}` → session cookies, which skips 500 scrypt logins). Re-runnable any number of times; no DB reset. |
| Time | Tests read **server time** (`GET /__test/clock`) and create drops with `opens_at = serverNow − 1s`. Expiry uses `POST /__test/clock/advance {ms}`: a monotonic offset on the API's `Clock`, then **one synchronous sweeper run** (awaits any in-flight sweep). No sleeps. |
| Async webhooks | Tests call the mock provider's `POST /simulate {paymentId, script, mode:'sync'}`. The provider replies only after every scripted delivery got its HTTP response from the API, so the state is final when `await` returns. |
| "Did concurrency really happen?" | 500 requests fired with `Promise.all` against an API with a 20-connection pg pool. Real contention happens inside Postgres, because each inventory decision is a single SQL statement and the Node event loop serializes nothing. |
| Proving the end state | The admin stock endpoint returns the counters. `GET /__test/invariants/:offerId` **recomputes** from `units`/`orders`/`usage` and diffs against the counters. DB `CHECK`s are the backstop. |

The test-only routes `/__test/*` are mounted only when `TEST_CONTROLS=true` and need an `X-Test-Token` header. The config schema **refuses to start** if `TEST_CONTROLS=true` and `NODE_ENV=production`.

| # | Test | Setup → action | Assertions |
|---|---|---|---|
| 1 | **No oversell (pooled)** | Pooled drop, 50 units, limit 1. 500 players each run reserve → checkout → simulate `succeeded` in parallel. | exactly 50 reserve `201`, 450 `409 SOLD_OUT`; 50 confirmed orders; stock `0/0/50`; invariants diff empty |
| 2a | **Same serial** | Numbered drop, 10 serials. 50 players reserve serial #7 in parallel; the winner pays. | 1 × `201`, 49 × `409 SERIAL_TAKEN`; unit #7 `sold` once; stock `9/0/1` |
| 2b | **Per-player limit** | Pooled drop, 100 units, limit 2. One player fires 20 parallel reserves (qty 1), pays both, then fires 20 more. | first round exactly 2 × `201`, 18 × `409 LIMIT_EXCEEDED`; second round 0 × `201`; `usage.purchased = 2` |
| 3 | **Webhook correctness** | Reserve + checkout. Script: `succeeded` ×3 (one exact redelivery sent in parallel), then a late `failed`. Plus one tampered-signature delivery. | 1 confirmed order; payment `succeeded`; webhook results `[applied, duplicate, duplicate, ignored_stale]`; tampered → `401`, nothing written; stock `sold=1, reserved=0` |
| 4 | **Reservation expiry** | Drop with 3 units. Player A reserves 3; player B gets `409`. `clock/advance(TTL + 1s)`. | A's order `expired`, stock back to `3/0/0`, B's reserve → `201`; A's late checkout → `409 EXPIRED` |

**Report:** a small custom Vitest reporter writes `proof-report.json` (`test, pass, expected/actual, stock {total, available, reserved, sold}`). `.claude/skills/verify-dropvault/SKILL.md` checks `/api/health`, runs the command above and prints a pass/fail table with stock numbers. Optional `PROOF_REPEAT=5` repeats the concurrency tests to catch flakiness.

Fast in-process tests sit alongside: the pure `nextPaymentState(current, event)` table and the `Clock`/sweeper with a `FakeClock`. They give quick feedback but are not the proofs.

---

## 4. Stack, Layout, Debugging

```
apps/api            Fastify + TS, pg (raw SQL), zod; serves /api
apps/web            React 19 + Vite + TS, TanStack Query, React Router, Mantine (themed)
apps/payments-mock  Fastify + TS; pay page (succeed / fail / slow / chaos), /simulate, /refunds
packages/shared     zod DTOs + error codes shared by FE and BE
tests/proof         Vitest black-box proof tests + reporter
db/migrations       plain SQL, applied by dbmate container
compose.yaml        postgres, migrate, seed, api, web (nginx: SPA + /api proxy → same origin), payments-mock, mailpit
compose.dev.yaml    overlay: bind mounts, tsx watch, --inspect ports, Vite dev server
```

- **Why raw `pg` instead of an ORM:** the concurrency SQL (conditional `UPDATE … RETURNING`, `FOR UPDATE SKIP LOCKED`, lock order) must be visible and reviewable line by line. Prisma hides exactly that.
- **Setup in 2 commands:** `./scripts/bootstrap.sh` writes `.env` with random secrets (`openssl rand`), so no secrets live in the repo. Then `docker compose up --build`, where `migrate` → `seed` → apps start in order via `depends_on: condition: service_completed_successfully`. The seed is idempotent and **relative to seed time**: 3 games, about 150 offers, 2 drops opening at +5 and +15 min, `player1…player5` and `admin` logins listed in the README.
- **Fail-fast config:** a zod env schema checked at startup (`DATABASE_URL`, `WEBHOOK_SECRET`, `PROVIDER_API_KEY`, `RESERVATION_TTL_SECONDS`, `TEST_CONTROLS`, …).
- **Auth:** opaque session cookie (`HttpOnly; SameSite=Lax`). Only its hash is stored. `requireRole('admin')` on all `/api/admin/*` routes, enforced on the server. Same origin through nginx, so no CORS is needed. Purchases and receipts are always queried `WHERE recipient_id = session.user_id` (admin excepted).

**Debugging:**

| Area | What you get |
|---|---|
| Node | `compose.dev.yaml` runs `tsx watch --inspect=0.0.0.0:9229` (api) and `:9230` (mock). `.vscode/launch.json` has "Attach API", "Attach Mock" and "Debug proof test" (Vitest `--inspect-brk`). The built images run with `--enable-source-maps`. |
| Logs | pino JSON logs (pretty in dev), with `x-request-id` generated or propagated (also sent to the provider and echoed in webhooks). Every state transition is logged with `orderId/paymentId/offerId/from/to`. Error bodies are `{code, message, requestId}`, and the UI shows the requestId. |
| Postgres | `log_lock_waits=on`, `deadlock_timeout=1s`, `log_min_duration_statement=100`, `pg_stat_statements`, `application_name` per service; port 5432 exposed for psql/DBeaver. |
| Domain | The back-office stock view shows counters plus a **reconcile** badge (same check as `/__test/invariants`). The order detail shows the full webhook history with `result`. The mock pay page shows its delivery log. `/api/health` returns DB status, `serverTime` and `clockOffsetMs`. |
| Frontend | Vite source maps, TanStack Query Devtools (dev only), typed API client from `packages/shared`. |

---

## Proposed Changes (implementation order, one or more real commits each)

1. **Scaffold:** pnpm workspace, tsconfig base, ESLint/Prettier, `CLAUDE.md`, compose with postgres + dbmate, `bootstrap.sh`.
2. **Schema + seed:** `0001_init.sql` as above; seed script.
3. **API core:** config, Clock, pg pool/transaction helper, auth/sessions, error contract, logging.
4. **Inventory core:** reserve (pooled/numbered/limit/gift), checkout, release, sweeper, confirm, webhook state machine, refund job, test controls.
5. **Mock provider:** pay page, signing, `/simulate`, `/refunds`.
6. **Proof tests + reporter + verify skill.** Built early, before the UI, so the core is proven first.
7. **Web:** theme + component layer, catalog + DateTimeRangeFilter, offer page + SerialPicker (keyboard grid), reservation countdown, order status page, My purchases + QR, gift claim.
8. **Back office:** create drop, live stock (2 s poll), orders + webhook history; the proposed extra capability is "pause drop", written up.
9. **Docs:** README, DECISIONS.md (this content + written KPIs + scale + AI workflow), AI_LOG.md.

## Verification Plan

### Automated Tests
- `docker compose up --build` from a clean clone (time it; must be < 10 min).
- `docker compose --profile test run --rm proof-tests`: all 4 green; `PROOF_REPEAT=5` for flakiness.
- `pnpm -r typecheck && pnpm -r test` (unit: state machine, clock/sweeper).

### Manual Verification
- Log in as `player1`, reserve a numbered skin with the keyboard, watch the countdown, pay via "slow" and see the order page wait for the webhook.
- Gift to `player2`, open the Mailpit link as `player2`, claim, see the QR. A second claim must be rejected.
- `player1` must get `403` on `/api/admin/*`; the admin sees live stock move during an opening drop.
