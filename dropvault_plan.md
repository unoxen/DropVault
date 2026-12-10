# DropVault — Section 4 Decisions, Core Data Model, Proof-Test Strategy

**Goal:** choose all 7 Section 4 decisions with PostgreSQL as the only store and no cache layer, define the schema those decisions need, and show how the 4 proof tests run deterministically against the running `docker compose` stack. Stack: React + TS, Node + TS, built so it is easy to debug.

The decisions below are worded so they can go into `DECISIONS.md` almost as-is. **Rev 2** adds your answers: `AGENTS.md`-first agent setup, a fake clock with a reset endpoint, the gift link as a log line, and recipient login required to claim. **Rev 3** adds the grill-session results: gift visibility and claim rules, pool and timeout policy, reserve/checkout idempotency, clock-vs-sweeper safety, a trimmed setup, and a failure-modes register (Section 6).

## User Review Required

> [!IMPORTANT]
> **Core idea of the design.** Every state change is **one conditional `UPDATE` guarded by the expected from-state**, run in one short Postgres transaction under READ COMMITTED. DB `CHECK` constraints are the last line of defence. No Redis, no queue, no SERIALIZABLE retries. Everything below follows from this rule.

> [!WARNING]
> **Clock reset makes time go backwards on purpose.** `POST /__test/clock/reset` sets the offset back to 0. This is safe for stock: going backwards only *delays* the expiry of reservations created during the advanced window (by ≤ TTL). It can never release or oversell anything. One side effect cannot be undone: while the clock is advanced (a few seconds during Test 4), the sweeper may expire *real* demo reservations early. So run `verify` when nobody is demoing. This goes into README and DECISIONS.

### Resolved decisions (from your answers)

| # | Topic | Resolution |
|---|---|---|
| — | AI tooling | Antigravity/Gemini. `AGENTS.md` is the main instructions file; `CLAUDE.md` is a short pointer to it. The verify skill lives in `.agents/skills/verify-dropvault/SKILL.md`; `.claude/skills/verify-dropvault/SKILL.md` only references it. |
| 1 | Late payment | Always auto-refund (D5). |
| 2 | Test clock | Fake, controllable clock in test mode, plus a **reset endpoint** that runs when Proof Test #4 finishes (and before the suite starts). |
| 3 | UI library | Mantine with a custom theme. |
| 4 | Gift link | **Log line only** (no Mailpit). The recipient **must be logged in** to claim. |
| 5 | Sold out | `available = 0`; can flip back to `live` when reservations expire. |
| 6 | Gift visibility | My purchases = orders where I'm **buyer OR recipient**, labelled "Gift to X" / "Gift from Y". The buyer sees payment status, refund and claim state (link sent / opened / link expired), but **no receipt QR**. The recipient sees only **confirmed** gifts, with receipt + QR. Late-refunded gifts are visible to the buyer only. |
| 7 | Expired unclaimed gift link | Only a delivery event: ownership, stock and the recipient's limit don't change. No re-send in v1 (known gap). |
| 8 | Gift claim behaviour | Explicit **"Open gift" button** (a mutation, not an effect). The token survives login via `?next=`. Recipient reopening a claimed link → `409 ALREADY_CLAIMED` + link to My purchases; anyone else → generic `404`. `Referrer-Policy: no-referrer` on the gift page. |
| 9 | Gift-hold griefing | **Written up in DECISIONS only**, no code in v1 (see F4). |
| 10 | Pool / timeouts | Pool max 20, acquire timeout 10 s → `503 SERVER_BUSY` + `Retry-After`. `lock_timeout=3s`, `statement_timeout=5s` (→ 503), `idle_in_transaction_session_timeout=10s`. Proof tests call `api:3000` directly and assert **zero 5xx**. |
| 11 | Reserve double-click | **Required `Idempotency-Key`** header; `UNIQUE (buyer_id, idempotency_key)`; the same key returns the existing order. Test 2b uses distinct keys. Button disabled while pending. |
| 12 | Real traffic while the clock is advanced | Accept and document ("run verify when nobody is demoing"). Advance and reset are logged at `WARN` with the offset. |
| 13 | Setup trimming | Removed: the dbmate container (API runs migrations at boot), `compose.dev.yaml` (host `pnpm dev`), the nginx container (API serves the SPA), `pg_stat_statements`. |

## Open Questions

None blocking.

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
- **Per-player limit:** **one statement** that also covers a player's first-ever request (no separate insert-then-update):
  ```sql
  INSERT INTO player_offer_usage (offer_id, player_id, held) VALUES ($1, $2, $q)
  ON CONFLICT (offer_id, player_id) DO UPDATE SET held = player_offer_usage.held + EXCLUDED.held
    WHERE player_offer_usage.held + player_offer_usage.purchased + EXCLUDED.held
          <= (SELECT per_player_limit FROM offers WHERE id = $1)
  RETURNING held;          -- 0 rows → LIMIT_EXCEEDED  ($q <= limit is validated beforehand for the insert path)
  ```
  When 20 first-time requests arrive together, 19 wait on the unique-index insert of the first. After it commits they take the `DO UPDATE` path, which locks the row and checks the limit against its newest version. If the first rolls back, the next one inserts instead. Parallel requests from one player serialize on **their own row**, so other players are unaffected. The limit is charged to the **recipient** (gifts), and the limit value is read inside the statement, so an admin change mid-drop applies at once.
- **Reserve idempotency:** `Idempotency-Key` header (UUID) is required. `orders.idempotency_key` has `UNIQUE (buyer_id, idempotency_key)`, and the order `INSERT … ON CONFLICT DO NOTHING` is the first statement. On conflict the API returns the existing order with `200` (a second request with the same key waits until the first commits or rolls back).
- **Checkout idempotency:** `INSERT INTO payments … ON CONFLICT (order_id) DO NOTHING RETURNING`. If no row comes back, the API returns the existing `pending` payment's pay URL. A double-click never surfaces `23505` as a 500.
- **Global lock order** (every code path): `payment → order → usage → units → offer`. **No external I/O while holding a pooled connection**: no provider call inside a transaction. If checkout or refund held a connection while calling the provider, the provider's webhook would also need a connection, and with the pool exhausted both would wait until the acquire timeout.
- **Considered:** SERIALIZABLE (gives 40001 storms under 500-way contention and needs retry loops); optimistic versioning (same retry problem on a hot row); Redis Lua (second source of truth, ruled out); queue (adds latency and infrastructure).
- **Trade-off:** correctness depends on writing SQL with discipline (from-state guards). The DB `CHECK`s catch any mistake as an error instead of an oversell. `SKIP LOCKED` "any available" can return a false SOLD_OUT while another transaction that will roll back holds a lock. That is acceptable: the client may retry.

### D3 — Reservation state & expiry: **Postgres ledger + scheduled sweeper + expiry check on write**

- The state lives in `orders` (`status='reserved'`, `expires_at = clock.now() + RESERVATION_TTL` with a default of 420 s, set from config). There is no extend endpoint, and `expires_at` is never updated.
- **Sweeper:** runs inside the API process every 1 s. It selects due rows with `FOR UPDATE SKIP LOCKED LIMIT 200` and calls `releaseOrder()`, which is a from-state-guarded transition shared with the "payment failed" path. It is single-flight in-process and safe if the API has several replicas.
- **Forced sweep** (`sweepNow()`, used by `clock/advance`) has two required properties: (1) it **waits for the in-flight tick and then starts a fresh run** that reads `clock.now()` again. Returning the in-flight promise would reuse the old `now` and flake. (2) It locks with `FOR UPDATE` **without `SKIP LOCKED`**, so an order briefly locked by a checkout or webhook is waited for, not skipped.
- **One `now` per unit of work:** each request, sweeper tick or webhook reads `clock.now()` once and passes that value to every statement. A reset can then never produce `created_at > expires_at` inside one transaction.
- **Expiry check on write:** confirmation and checkout require `status='reserved' AND expires_at > $now`, so **correctness never depends on when the sweeper runs**. The sweeper only decides how quickly units come back (≤ 1 s late).
- **Clock:** an injected `Clock` interface. All time comparisons pass `$now` from the app; SQL `now()` is never used for business logic. Production uses `SystemClock`. In test mode `ControllableClock.now() = Date.now() + offsetMs`, where `offsetMs ≥ 0` and lives in memory in the single API process (a restart also resets it). It has two operations: `advance(ms)` adds to the offset, `reset()` sets it to 0. This is what makes the expiry test controllable.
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
| Hashed JS/CSS bundles | browser, via API (fastify-static) headers | `immutable, max-age=1y`; `index.html` is `no-cache` |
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
-- db/migrations/0001_init.sql  (applied by the API's migration runner at boot)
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
  idempotency_key uuid NOT NULL,            -- from the Idempotency-Key header on reserve
  receipt_id text UNIQUE,                   -- 'rcpt_' + base64url(16 random bytes), set on confirm
  UNIQUE (buyer_id, idempotency_key),
  CHECK ((status = 'confirmed') = (receipt_id IS NOT NULL)));
CREATE INDEX orders_due ON orders (expires_at) WHERE status = 'reserved';
CREATE INDEX ON orders (recipient_id, created_at DESC);
CREATE INDEX ON orders (buyer_id, created_at DESC);   -- My purchases = buyer OR recipient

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

Tests call the API **directly at `http://api:3000`** inside the compose network, so no proxy connection limit sits between them and the API. Every concurrency test also asserts **zero 5xx**: each response must be one of the expected `2xx`/`409` codes, and a `503 SERVER_BUSY` fails the test.

| Source of non-determinism | How it is removed |
|---|---|
| Shared or seed data | Each test **creates its own drop** through the admin API (unique title per run id) and its own **ephemeral players** (`POST /__test/players {count}` → session cookies, which skips 500 scrypt logins). Re-runnable any number of times; no DB reset. |
| Time | Tests read **server time** (`GET /__test/clock`) and create drops with `opens_at = serverNow − 1s`. Expiry uses `POST /__test/clock/advance {ms}`, which adds to the fake clock's offset and then does **one synchronous sweeper run** (it awaits any in-flight sweep). `POST /__test/clock/reset` sets the offset back to 0. It runs in Test #4's `afterAll`, so it also runs when the test fails, and once in `globalSetup` in case an earlier run crashed in the middle. No sleeps. |
| Tests interfering with each other | The clock is global, so proof-test **files run sequentially** (`fileParallelism: false`, sorted by filename `01-…` to `04-…`). Concurrency happens *inside* a test, never *between* tests, so Test #4's clock change can never expire Tests #1–#3's reservations. |
| Async webhooks | Tests call the mock provider's `POST /simulate {paymentId, script, mode:'sync'}`. The provider replies only after every scripted delivery got its HTTP response from the API, so the state is final when `await` returns. |
| "Did concurrency really happen?" | 500 requests fired with `Promise.all` against an API with a 20-connection pg pool. Real contention happens inside Postgres, because each inventory decision is a single SQL statement and the Node event loop serializes nothing. |
| Proving the end state | The admin stock endpoint returns the counters. `GET /__test/invariants/:offerId` **recomputes** from `units`/`orders`/`usage` and diffs against the counters. DB `CHECK`s are the backstop. |

The test-only routes `/__test/*` are mounted only when `TEST_CONTROLS=true` and need an `X-Test-Token` header. The config schema **refuses to start** if `TEST_CONTROLS=true` and `NODE_ENV=production`.

| # | Test | Setup → action | Assertions |
|---|---|---|---|
| 1 | **No oversell (pooled)** | Pooled drop, 50 units, limit 1. 500 players each run reserve → checkout → simulate `succeeded` in parallel. | exactly 50 reserve `201`, 450 `409 SOLD_OUT`; 50 confirmed orders; stock `0/0/50`; invariants diff empty |
| 2a | **Same serial** | Numbered drop, 10 serials. 50 players reserve serial #7 in parallel; the winner pays. | 1 × `201`, 49 × `409 SERIAL_TAKEN`; unit #7 `sold` once; stock `9/0/1` |
| 2b | **Per-player limit** | Pooled drop, 100 units, limit 2. One **first-time** player (no usage row yet) fires 20 parallel reserves (qty 1, **20 distinct Idempotency-Keys**), pays both, then fires 20 more. Plus: a **second** player sends 2 parallel requests with the **same** key. | first round exactly 2 × `201`, 18 × `409 LIMIT_EXCEEDED`; second round 0 × `201`; `usage.purchased = 2`; same-key pair → one `201` + one `200` with the **same orderId**, `held = 1`; zero 5xx |
| 3 | **Webhook correctness** | Reserve + checkout. Script: `succeeded` ×3 (one exact redelivery sent in parallel), then a late `failed`. Plus one tampered-signature delivery. | 1 confirmed order; payment `succeeded`; webhook results `[applied, duplicate, duplicate, ignored_stale]`; tampered → `401`, nothing written; stock `sold=1, reserved=0` |
| 4 | **Reservation expiry** | Drop with 3 units. Player A reserves 3; player B gets `409`. `clock/advance(TTL + 1s)`. **Teardown:** `clock/reset`, then assert `clockOffsetMs = 0`. | A's order `expired`, stock back to `3/0/0`, B's reserve → `201`; A's late checkout → `409 EXPIRED`; after reset the offset is 0 |

```ts
// tests/proof/04-expiry.proof.ts (shape)
describe('KPI: reservation expiry', () => {
  afterAll(() => testApi.resetClock());        // always runs, even on failure
  it('returns units to stock after TTL with no real waiting', async () => {
    const drop = await admin.createDrop({ stockType: 'pooled', totalStock: 3, perPlayerLimit: 3, opensAt: (await testApi.now()) - 1000 });
    const [a, b] = await testApi.createPlayers(2);
    const held = await a.reserve(drop.id, { quantity: 3 });
    expect(held.status).toBe(201);
    expect((await b.reserve(drop.id, { quantity: 1 })).body.code).toBe('SOLD_OUT');
    await testApi.advanceClock(TTL_MS + 1000);  // also runs one sweep synchronously
    expect(await admin.stock(drop.id)).toMatchObject({ available: 3, reserved: 0, sold: 0 });
    expect((await b.reserve(drop.id, { quantity: 1 })).status).toBe(201);
    expect((await a.checkout(held.body.orderId)).body.code).toBe('EXPIRED');
  });
});
```

**Report:** a small custom Vitest reporter writes `proof-report.json` (`test, pass, expected/actual, stock {total, available, reserved, sold}`). The verify skill (`.agents/skills/verify-dropvault/SKILL.md`) checks `/api/health`, runs `./scripts/verify.sh` and relays the pass/fail table with stock numbers (see Section 5). Optional `PROOF_REPEAT=5` repeats the concurrency tests to catch flakiness.

Fast in-process tests sit alongside: the pure `nextPaymentState(current, event)` table and the `Clock`/sweeper with a `FakeClock`. They give quick feedback but are not the proofs.

---

## 4. Stack, Layout, Debugging

```
apps/api            Fastify + TS, pg (raw SQL), zod; serves /api AND the built SPA (fastify-static)
apps/web            React 19 + Vite + TS, TanStack Query, React Router, Mantine (themed)
apps/payments-mock  Fastify + TS; pay page (succeed / fail / slow / chaos), /simulate, /refunds
packages/shared     zod DTOs + error codes shared by FE and BE
tests/proof         Vitest black-box proof tests + reporter
db/migrations       plain SQL, applied by the API at boot (~30-line runner, pg_advisory_lock, schema_migrations)
Dockerfile          ONE multi-stage image (builds web + api + mock + tests)
compose.yaml        postgres, api (:8080 → 3000), payments-mock (:4000), same image; profile `test`: proof-tests (same image)
```

**Dev workflow (no dev overlay):** `docker compose up postgres payments-mock`, then `pnpm dev` on the host (`tsx watch --inspect` for the API, Vite on :5173 with a `/api` proxy). Reviewers still need only Docker.

- **Why raw `pg` instead of an ORM:** the concurrency SQL (conditional `UPDATE … RETURNING`, `FOR UPDATE SKIP LOCKED`, lock order) must be visible and reviewable line by line. Prisma hides exactly that.
- **Setup in 2 commands:** `./scripts/bootstrap.sh` writes `.env` with random secrets (`openssl rand`), so no secrets live in the repo. Then `docker compose up --build`. API boot order: validate config → apply migrations under `pg_advisory_lock` → seed if the DB is empty → listen. `api` depends on `postgres` being healthy. Re-seed with `docker compose exec api node dist/seed.js --reset`. The seed is idempotent and **relative to seed time**: 3 games, about 150 offers, 2 drops opening at +5 and +15 min, `player1…player5` and `admin` logins listed in the README.
- **Fail-fast config:** a zod env schema checked at startup (`DATABASE_URL`, `WEBHOOK_SECRET`, `PROVIDER_API_KEY`, `RESERVATION_TTL_SECONDS`, `TEST_CONTROLS`, …).
- **Auth:** opaque session cookie (`HttpOnly; SameSite=Lax`). Only its hash is stored. `requireRole('admin')` on all `/api/admin/*` routes, enforced on the server. The API serves the SPA, so everything is same-origin and no CORS is needed. **My purchases** = `WHERE buyer_id = $me OR recipient_id = $me`. The DTO is shaped per viewer: the receipt ID/QR goes **only to the recipient** and only on `confirmed`; non-confirmed gift orders are **hidden from the recipient**; claim state (`sent / opened / link_expired`) goes to the buyer. `GET /api/receipts/:id` allows the recipient or an admin. An unauthorized order or receipt returns `404`, never `403`, so IDs can't be probed.
- **Gift link (log line only + recipient login required):**
  - In the confirm transaction, the app creates a 32-byte random token and stores only its sha256 in `gift_claims` (`expires_at = now + GIFT_CLAIM_TTL_HOURS`, default 72).
  - **After commit** it writes one log line: `{"event":"gift.link_issued","orderId":…,"recipient":"player2","claimUrl":"http://localhost:8080/gift/<token>"}`. The README says: `docker compose logs api | grep gift.link_issued`.
  - `/gift/:token` sends the user to `/login?next=/gift/<token>` if needed. Once logged in, the page shows an **"Open gift" button**, a TanStack mutation (not an effect, so StrictMode's double effect run can't fire it twice), which calls `POST /api/gifts/claim {token}`. Claiming is one atomic statement: `UPDATE gift_claims g SET claimed_at=$now FROM orders o WHERE g.token_hash=$h AND g.claimed_at IS NULL AND g.expires_at > $now AND o.id=g.order_id AND o.recipient_id=$sessionUser RETURNING …`. On 0 rows, a follow-up read decides the answer: recipient + already claimed → `409 ALREADY_CLAIMED` (with a link to My purchases); everything else (wrong user, expired, unknown) → generic `404 GIFT_LINK_INVALID`. A **wrong user does not use up the token** because the recipient check is inside the same `UPDATE`'s `WHERE`. An integration test proves it: player3 claims → 404, then player2 claims → 200. The page sends `Referrer-Policy: no-referrer`.
  - Trade-off: the raw token appears in logs. That is acceptable because the token alone is useless without the recipient's session, and it is single-use and expiring. Before production: a real mailer, and no tokens in logs.
  - The gift shows in the recipient's My purchases whether or not it has been claimed. The raw token is never stored, so a lost link cannot be re-sent in v1 (written up as a known gap).

**Debugging:**

| Area | What you get |
|---|---|
| Node | Host `pnpm dev` runs `tsx watch --inspect=9229` (api) and `--inspect=9230` (mock). `.vscode/launch.json` has "Launch API", "Launch Mock", "Debug proof test" (Vitest `--inspect-brk`, `API_URL=http://localhost:8080`) and "Attach 9229". The image runs with `--enable-source-maps`. |
| Logs | pino JSON logs (pretty in dev), with `x-request-id` generated or propagated (also sent to the provider and echoed in webhooks). Every state transition is logged with `orderId/paymentId/offerId/from/to`. Error bodies are `{code, message, requestId}`, and the UI shows the requestId. |
| Postgres | `log_lock_waits=on`, `deadlock_timeout=1s`, `log_min_duration_statement=100` (command flags only), `application_name` per service; port 5432 exposed for psql/DBeaver. 55P03/57014/pool timeouts are logged with the requestId and mapped to 503. |
| Domain | The back-office stock view shows counters plus a **reconcile** badge (same check as `/__test/invariants`). The order detail shows the full webhook history with `result`. The mock pay page shows its delivery log. `/api/health` returns DB status, `serverTime` and `clockOffsetMs`. |
| Frontend | Vite source maps, TanStack Query Devtools (dev only), typed API client from `packages/shared`. |

---

## 5. Agent Instructions & Verify Skill

The logic lives in one place: `scripts/verify.sh`. Both skill files only point to it, so the Antigravity and Claude entry points can never drift apart.

#### [NEW] AGENTS.md
The main agent instructions:
- **Project map and commands:** setup, dev overlay, verify, typecheck.
- **Non-negotiable rules:** every state change is a from-state-guarded `UPDATE`; the global lock order is `payment → order → usage → units → offer`; no external I/O while holding a pooled connection; time is read once per unit of work from `Clock` (never SQL `now()` or `Date.now()` in domain code); never weaken a proof-test assertion; no secrets in the repo.
- **Definition of done:** typecheck and unit tests green, plus the verify skill green.
- **Prompt logging:** every main prompt goes into `AI_LOG.md`.

#### [NEW] CLAUDE.md
```md
# CLAUDE.md
All agent instructions for this repository live in [AGENTS.md](./AGENTS.md). Read and follow it.

@AGENTS.md
```

#### [NEW] .agents/skills/verify-dropvault/SKILL.md (the real skill)
```md
---
name: verify-dropvault
description: Runs the four DropVault proof tests against the running stack and prints a pass/fail report with stock numbers. Use before committing inventory, payment, or expiry changes, and before submission.
---
1. Check the stack is up: `curl -fsS http://localhost:8080/api/health`. If it fails, tell the user to run
   `docker compose up --build` and stop. Do not start or change the stack yourself.
2. Run `./scripts/verify.sh`. It runs the proof-tests container against the running stack, sequentially
   (01→04). Test #4 resets the fake clock in its teardown.
3. Print the report table exactly as the script outputs it. On failure, quote the failing assertion and the
   stock numbers. Do not retry, and do not edit tests to make them pass.
4. Confirm `clockOffsetMs` is 0 in `/api/health` afterwards; report it if not.
```

#### [NEW] .claude/skills/verify-dropvault/SKILL.md (reference only)
```md
---
name: verify-dropvault
description: Runs the four DropVault proof tests against the running stack and prints a pass/fail report with stock numbers.
---
The real instructions are in `.agents/skills/verify-dropvault/SKILL.md`. Read that file and follow it exactly.
```

#### [NEW] scripts/verify.sh
Runs `docker compose --profile test run --rm proof-tests`. The container runs Vitest, and its reporter prints the table from `proof-report.json`, so the host needs no Node or jq. The script exits non-zero if any test fails.
```
DropVault proof report  run=7f3a2c  clockOffsetMs(after)=0
#   KPI                       Result  Stock total/avail/res/sold  Detail
1   No oversell (pooled)      PASS    50 / 0 / 0 / 50             500 attempts → 50 confirmed, 450 SOLD_OUT
2a  Same serial               PASS    10 / 9 / 0 / 1              50 attempts on #7 → 1 winner
2b  Per-player limit          PASS    100 / 98 / 0 / 2            20+20 parallel, limit 2 → 2 units
3   Webhook correctness       PASS    1 / 0 / 0 / 1               3× succeeded + late failed → 1 confirmed; tampered → 401
4   Reservation expiry        PASS    3 / 2 / 1 / 0               expired after TTL+1s (fake clock), re-reserved by B
```

---

## 6. Failure-Modes Register (from the grill session)

| # | Failure mode | Status | Mitigation |
|---|---|---|---|
| F1 | The buyer of a late-refunded gift can't see the refund; the recipient sees a gift they never got | **Plan bug, fixed** | My purchases = buyer OR recipient, with a DTO shaped per viewer (#6) |
| F2 | A wrong player uses up the gift token | Not possible | Recipient check inside the claim `UPDATE`'s `WHERE`; locked in by an integration test |
| F3 | The rightful recipient loses the claim (StrictMode double effect, token lost in the login redirect) | Fixed | "Open gift" button as a mutation, `?next=`, `409 ALREADY_CLAIMED` for the recipient (#8) |
| F4 | Gift-hold griefing: an attacker reserves gifts for a victim and fills the victim's limit for 7 min, repeatedly, at no cost | **Accepted, documented** | Before production: rate limits per buyer, at most 1 active gift hold per buyer per offer, bot protection (#9) |
| F5 | A pool of 20 under 500 parallel requests → 500s | Not with node-pg (it queues) | Bounded: 10 s acquire timeout → 503, lock/statement/idle timeouts, zero-5xx assertion (#10) |
| F6 | Pool deadlock: a connection held across a provider HTTP call while the provider's webhook needs a connection | Prevented by rule | "No external I/O while holding a connection" in AGENTS.md; checkout uses a signed URL (no outbound call); refund runs after commit |
| F7 | Proxy connection cap (nginx `worker_connections`) → 502s under the 500-request test | Removed | No nginx; tests hit `api:3000` directly |
| F8 | First-time player's 20 parallel requests race on the missing usage row | Safe | Single-statement upsert with a guarded `DO UPDATE` under READ COMMITTED |
| F9 | Double-click on checkout → `23505` unique violation → 500 | **Plan bug, fixed** | `ON CONFLICT (order_id) DO NOTHING` + return the existing pay URL |
| F10 | Double-click on reserve → two holds | Fixed | Required `Idempotency-Key` (#11) |
| F11 | The forced sweep joins an in-flight tick (stale `now`) or skips a locked row → flaky Test #4 | Fixed by design | `sweepNow()` = wait for the tick, then a fresh run with a fresh `now`, no `SKIP LOCKED` |
| F12 | A clock change in the middle of a transaction, or a real webhook during the advanced window | Contained, documented | One `now` per unit of work; signature skew uses real time; an in-flight real payment during the ~1 s advance may be judged late → auto-refunded; advance/reset logged at WARN (#12) |

---

## Proposed Changes (implementation order, one or more real commits each)

1. **Scaffold:** pnpm workspace, tsconfig base, Prettier + `tsc --strict` as the gate (ESLint only if time allows), `AGENTS.md` + `CLAUDE.md` pointer, one multi-stage `Dockerfile`, `compose.yaml` (postgres, api, payments-mock, proof-tests profile), `bootstrap.sh`, `.vscode/launch.json`.
2. **Schema + seed:** `0001_init.sql` as above; seed script.
3. **API core:** config, Clock, pg pool/transaction helper, auth/sessions, error contract, logging.
4. **Inventory core:** reserve (pooled/numbered/limit/gift, Idempotency-Key), idempotent checkout, release, sweeper + `sweepNow()`, confirm, webhook state machine, refund job, pool/timeout → 503 mapping, test controls. Buyer/recipient purchases DTO and gift claim (+ wrong-user integration test).
5. **Mock provider:** pay page, signing, `/simulate`, `/refunds`.
6. **Proof tests + reporter + `scripts/verify.sh` + both verify skill files.** Built early, before the UI, so the core is proven first.
7. **Web:** theme + component layer, catalog + DateTimeRangeFilter, offer page + SerialPicker (keyboard grid), reservation countdown, order status page, My purchases + QR, gift claim.
8. **Back office:** create drop, live stock (2 s poll), orders + webhook history; the proposed extra capability is "pause drop", written up.
9. **Docs:** README (includes how to find the gift link in the logs, and when to run verify), DECISIONS.md (this content + written KPIs + scale + the F1–F12 register summarized, including gift-hold griefing + an AI workflow section covering the Antigravity/Gemini setup via `AGENTS.md` and one example where the AI was wrong), AI_LOG.md (prompts word for word, in order).

## Verification Plan

### Automated Tests
- `docker compose up --build` from a clean clone (time it; must be < 10 min).
- `./scripts/verify.sh`: all 4 green; afterwards `GET /api/health` shows `clockOffsetMs: 0`. Run twice in a row to prove it can be re-run; `PROOF_REPEAT=5` to catch flakiness.
- Forced failure: break an assertion in Test #4 locally and confirm the reset still runs (offset 0).
- `pnpm -r typecheck && pnpm -r test` (unit: state machine, clock/sweeper).

### Manual Verification
- Log in as `player1`, reserve a numbered skin with the keyboard, watch the countdown, pay via "slow" and see the order page wait for the webhook.
- Gift to `player2`, take `claimUrl` from `docker compose logs api | grep gift.link_issued`, open it while logged in as `player3`: rejected, token still valid. Open it as `player2`: claimed, QR shown. Opening it again: rejected.
- `player1` must get `403` on `/api/admin/*`; the admin sees live stock move during an opening drop.
