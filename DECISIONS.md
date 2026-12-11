# DropVault — Architecture Decisions, Engineering KPIs & Operations

This document records the 7 architectural decisions behind DropVault, the Engineering KPIs (both proven and written), the failure-modes register (F1–F12), the proposed v2 Back Office capability (**Pause Drop**), and our AI workflow. Every code citation reflects the current implementation on `main`.

---

## Part 1 — Architectural Decisions (D1–D7)

### D1 — Inventory Model (`mix`: counters for pooled, per-unit rows + counters for numbered)

- **Options considered:**
  1. Pure counter columns on `offers` (cannot represent distinct `#1..#N` serial ownership).
  2. Pure per-unit rows in `units` for every offer (bloats inserts and table size for 10,000+ pooled drops).
  3. **Hybrid (`mix`):** counters on `offers` for pooled stock, plus one row per unit in `units` alongside mirrored counters on `offers` for numbered stock.
- **Choice:** Hybrid (`mix`).
- **How it works in DropVault:**
  - `offers` holds `total_stock`, `available_count`, `reserved_count`, `sold_count`, guarded by `CHECK (available_count + reserved_count + sold_count = total_stock)` and non-negative checks (`db/migrations/0001_init.sql`).
  - Pooled offers track holds via `orders` as the reservation ledger plus the counter triple on `offers`.
  - Numbered offers add `units (offer_id, serial)` with `PRIMARY KEY (offer_id, serial)`, `status IN ('available', 'reserved', 'sold')`, `order_id`, and `CHECK ((status = 'available') = (order_id IS NULL))`. Every reservation/confirmation/release updates both `units` and the `offers` counter triple in the same transaction (`apps/api/src/services/inventory.ts`, `apps/api/src/routes/webhooks.ts`).
  - `orders.serials int[]` preserves an immutable snapshot of claimed serials for order history and receipts even if an order later expires or fails.
- **Trade-off accepted:** All concurrent reservations for a single pooled offer serialize on its `offers` row (practical ceiling ~500–1,000 reserves/s per drop). Numbered offers distribute contention across individual `units` rows so conflicting buyers fail at the `units` lock without contending on `offers`.

---

### D2 — Concurrency Control (Atomic Conditional Updates & Ordered Row Locks under `READ COMMITTED`)

- **Options considered:**
  1. `SERIALIZABLE` isolation (high abort/retry rates under hot-row contention).
  2. Application-level optimistic locking with version columns (extra retry loops, read-then-write bugs).
  3. Redis distributed locks (dual source of truth, split-brain risk on failover).
  4. **PostgreSQL `READ COMMITTED` with single-statement conditional `UPDATE`/upserts and explicit ordered row locks.**
- **Choice:** `READ COMMITTED` + conditional `UPDATE`/upserts + strict global lock ordering.
- **How it works in DropVault:**
  - **Pooled reserve:** single conditional `UPDATE offers SET available_count = available_count - $2, reserved_count = reserved_count + $2 WHERE id = $1 AND available_count >= $2 AND opens_at <= $3 AND $3 < ends_at` (`apps/api/src/services/inventory.ts`). Under `READ COMMITTED`, PostgreSQL's `EvalPlanQual` re-evaluates the `WHERE` predicate after waiting for a concurrent writer's row lock.
  - **Numbered reserve:** explicit serial requests sort ascending and lock with `SELECT serial FROM units WHERE offer_id = $1 AND serial = ANY($2::int[]) AND status = 'available' ORDER BY serial ASC FOR UPDATE` (rolling back all-or-nothing with `409 SERIAL_TAKEN` if fewer rows lock). "Any available" requests use `ORDER BY serial ASC LIMIT $2 FOR UPDATE SKIP LOCKED` so concurrent buyers take disjoint serials without blocking one another.
  - **Per-player limit:** enforced in one atomic statement on `player_offer_usage` charged to `recipient_id`:
    `INSERT INTO player_offer_usage ... ON CONFLICT (offer_id, player_id) DO UPDATE SET held = player_offer_usage.held + EXCLUDED.held WHERE player_offer_usage.held + player_offer_usage.purchased + EXCLUDED.held <= (SELECT per_player_limit FROM offers WHERE id = $1)`. Safe even when a first-time player fires 20 parallel requests with no prior row.
  - **Idempotency:** reserve requires an `Idempotency-Key` UUID header backed by `UNIQUE (buyer_id, idempotency_key)` on `orders` (replaying identical params returns `200` with the existing order; mismatched params return `409 CONFLICT`). Checkout uses `INSERT INTO payments ... ON CONFLICT (order_id) DO NOTHING` so double-clicks return the existing payment and signed `payUrl`.
  - **Global lock order:** `payment → order → usage → units → offer` (ascending `serial` within `units`), preventing cross-transaction deadlocks between reserve, checkout, webhook confirmation, and sweeper release.
  - **No external I/O inside transactions or while holding a pooled connection:** checkout signs `payUrl` locally via HMAC; gift-link logging and provider refunds run strictly post-commit (`apps/api/src/routes/inventory.ts`, `apps/api/src/routes/webhooks.ts`, `apps/api/src/jobs/refunds.ts`).
  - **Pool & timeout policy (`apps/api/src/db/pool.ts`, `apps/api/src/http/errors.ts`):** `DB_POOL_MAX=20`, `connectionTimeoutMillis=10_000`, per-session `lock_timeout=3000`, `statement_timeout=5000`, `idle_in_transaction_session_timeout=10000`. PostgreSQL `55P03` (lock timeout), `57014` (statement timeout), and pool acquire timeouts map to `503 SERVER_BUSY` with `Retry-After: 1` (never `500`).
- **Trade-off accepted:** Strict lock ordering and short transactions require discipline across every new write path, and hot single-offer bursts beyond pool/lock timeout budgets shed load with `503 SERVER_BUSY` rather than queuing indefinitely.

---

### D3 — Reservation State & Expiry (Postgres Ledger + 1s Sweeper + Write-Time Expiry Guard)

- **Options considered:**
  1. Redis keyspace TTL notifications (loses atomicity with Postgres inventory; drops events on disconnect).
  2. External job scheduler / queue (extra operational dependency for v1).
  3. **Postgres `orders` ledger with immutable `expires_at`, a single-flight 1s sweeper, and write-time expiry guards.**
- **Choice:** Postgres ledger + single-flight 1s `ReservationSweeper` + write-time expiry checks.
- **How it works in DropVault:**
  - Every reservation inserts an `orders` row with `status = 'reserved'` and immutable `expires_at = now + RESERVATION_TTL_SECONDS` (default `420s`, no extend endpoint).
  - `ReservationSweeper` (`apps/api/src/jobs/sweeper.ts`) runs every `1000ms` (single-flight via `inFlight` promise, `batchSize = 200`), querying due rows via partial index `orders_due_idx` (`WHERE status = 'reserved'`), locking each with `FOR UPDATE SKIP LOCKED`, and calling shared `releaseOrder()` (`apps/api/src/services/inventory.ts`) — the same function used on `payment.failed`.
  - Correctness never depends on sweeper cadence: checkout (`checkoutOrder`) and webhook confirmation (`UPDATE orders ... WHERE id = $1 AND status = 'reserved' AND expires_at > $2`) enforce expiry at write time.
  - **Injected `Clock` (`apps/api/src/clock.ts`):** domain code reads `clock.now()` **once per unit of work** and passes it as a SQL parameter (never SQL `now()` or `Date.now()`). `SystemClock` is used by default; `ControllableClock` is enabled only when `TEST_CONTROLS=true` and is refused at startup if `APP_ENV=production` (`apps/api/src/config.ts`).
  - **Deterministic forced sweep (`POST /__test/clock/advance`):** `sweepNow()` awaits any in-flight scheduled tick, then executes a fresh `forced` pass reading the updated `clock.now()` and using `FOR UPDATE` (without `SKIP LOCKED`) so Proof Test #4 observes every expired hold immediately.
  - **Clock safety:** `POST /__test/clock/advance` and `/__test/clock/reset` log at `WARN` with the offset; Proof Test #4 resets the clock per iteration and in `afterAll`, `globalSetup` resets on suite start/teardown, and `scripts/verify.sh` installs an `EXIT`/`INT`/`TERM` trap (`reset_clock_if_shifted`). Because advancing the clock affects the shared API process, `./scripts/verify.sh` should only be run outside live demos.
- **Trade-off accepted:** Up to ~1 second of lag before an unclicked expired hold reappears as `available_count` during normal operation (while write-time guards already block late confirmation).

---

### D4 — Webhook Handling (HMAC Verification → Append-Only Audit Log → Locked State Machine)

- **Options considered:**
  1. Confirm purchase on browser redirect return URL (trivially spoofable, breaks on closed tab).
  2. Stateless webhook handler trusting event arrival order (fails on duplicates and out-of-order delivery).
  3. **Signed raw-body HMAC verification, append-only `webhook_events`, and pure state machine under `payments` row lock.**
- **Choice:** Signed raw-body webhook handler + `webhook_events` ledger + `nextPaymentState()` under `FOR UPDATE`.
- **How it works in DropVault:**
  - `apps/api/src/routes/webhooks.ts` parses raw request bytes before JSON parsing and validates `X-Signature: t=<unix>,v1=<hex>` using `HMAC-SHA256(secret, "<t>." + rawBody)`, `timingSafeEqual`, and real wall-clock skew `<= 300s` (`apps/api/src/payments/signing.ts`). Invalid or stale signatures return `401 UNAUTHORIZED` with zero DB writes.
  - Valid webhooks lock `SELECT ... FROM payments WHERE id = $1 FOR UPDATE`, validate `amountCents`, check `(payment_id, provider_event_id)` in `webhook_events` for exact duplicates, lock `orders`, and evaluate pure `nextPaymentState()` (`apps/api/src/payments/state-machine.ts`).
  - Every valid webhook appends a row to `webhook_events` with `result IN ('applied', 'duplicate', 'ignored_stale', 'late_refund', 'unknown_payment')` and returns HTTP `200` so the provider stops retrying.
  - On `confirm_order`, the transaction marks `payments.status = 'succeeded'`, sets `orders.status = 'confirmed'` with `confirmed_at` and unguessable `receipt_id`, converts `player_offer_usage.held → purchased`, marks numbered `units` `sold`, moves `offers.reserved_count → sold_count`, and inserts `gift_claims` (storing SHA-256 hash only) for gifts. Structured transition logs and `gift.link_issued` run strictly post-commit.

```mermaid
stateDiagram-v2
    [*] --> pending: checkout created
    pending --> succeeded: payment.succeeded (order reserved & unexpired)
    pending --> failed: payment.failed (releases stock)
    pending --> refund_pending: payment.succeeded (order expired)
    failed --> refund_pending: payment.succeeded (late capture dominates)
    refund_pending --> refunded: RefundWorker POST /refunds ok
    succeeded --> succeeded: duplicate / stale failed (no-op)
    failed --> failed: duplicate failed (no-op)
    refunded --> refunded: duplicate / stale failed (no-op)
```

- **Trade-off accepted:** Valid webhooks for unknown `paymentId`s return `200` (`unknown_payment`) and log to `webhook_events` rather than `404`, avoiding infinite retry storms from misrouted provider events.

---

### D5 — Late Payment (Never Oversell, Always Auto-Refund)

- **Options considered:**
  1. Re-allocate stock when a late `payment.succeeded` arrives (violates no-oversell if stock was already bought by someone else).
  2. Leave late payments stuck for manual ops review (poor player UX, requires manual support tooling).
  3. **Never oversell; transition payment to `refund_pending` and automatically refund via idempotent worker.**
- **Choice:** Never oversell, always auto-refund.
- **How it works in DropVault:**
  - When `payment.succeeded` arrives after `order.expires_at` (or after an earlier `payment.failed`), `nextPaymentState()` returns `mark_refund_pending` (`webhookResult = 'late_refund'`). The order stays `expired` (or transitions `reserved → expired` inline if the sweeper has not reached it yet), no inventory is consumed, and `payments.status` becomes `refund_pending` (`apps/api/src/routes/webhooks.ts`).
  - Post-commit, `RefundWorker.triggerSoon()` (plus a 1s polling fallback on `payments_refund_pending_idx`) reads pending rows, releases the DB connection, calls `POST /refunds` on `payments-mock` with `Idempotency-Key: <payment.id>`, and runs a conditional `UPDATE payments SET status = 'refunded', refund_ref = $2 WHERE id = $1 AND status = 'refund_pending'` (`apps/api/src/jobs/refunds.ts`).
  - **Viewer-shaped visibility (`apps/api/src/routes/orders.ts`, `apps/api/src/routes/admin.ts`):** the buyer sees a late-refunded order or gift in **My Purchases** and **Order Detail** flagged via `refundedLate` (`"Late payment refunded"` / `"Late payment refund in progress"`, never exposing a receipt QR); the recipient never sees unconfirmed or late-refunded gifts; Back Office displays `REFUNDED`, a `Late refund` badge, `refundRef`, and full `webhookEvents` history.
- **Trade-off accepted:** A buyer whose bank completes 1 second after TTL loses the drop even if stock is still available. In v2, an optional short post-expiry grace window (e.g., 30s where the sweeper holds off releasing stock while checkout rejects new attempts) could convert borderline late captures without risking oversell.

---

### D6 — Caching (No Server Cache in v1; Explicit HTTP & Client Policies)

- **Options considered:**
  1. Redis cache in front of catalog and stock counts in v1 (adds cache invalidation complexity, extra container, and stale-stock hazards).
  2. **No server-side cache in v1; explicit `Cache-Control` headers and TanStack Query policies, with a clean CDN micro-cache path for production scale.**
- **Choice:** No server cache in v1.
- **How it works in DropVault (`apps/api/src/http/server.ts`, `apps/api/src/routes/catalog.ts`, `apps/web/src/api/queries.ts`):**

| Surface / Endpoint                                                                 | HTTP `Cache-Control`                  | Client (TanStack Query) Policy                                                                               |
| ---------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Static hashed assets (`/assets/*`)                                                 | `public, max-age=31536000, immutable` | Browser immutable cache                                                                                      |
| `index.html` & SPA fallback                                                        | `no-cache`                            | Revalidate on navigation                                                                                     |
| `GET /api/games`                                                                   | `public, max-age=300`                 | `staleTime: 5 min`                                                                                           |
| `GET /api/offers` (catalog)                                                        | `no-store`                            | `staleTime: 5_000`, `placeholderData: keepPreviousData`                                                      |
| `GET /api/offers/:id` (offer detail)                                               | `no-store`                            | `staleTime: 0`, 2s `refetchInterval`; stops polling on terminal `4xx` (disabled as static fallback in admin) |
| `GET /api/admin/offers/:id/stock`                                                  | `no-store`                            | `staleTime: 0`, 2s poll; stops polling on terminal `4xx` (`ApiError` 400–499)                                |
| `GET /api/orders/:id`                                                              | `no-store`                            | `staleTime: 0`, 1s poll while `reserved`, `pending`, or `refund_pending`; stops on terminal state or `4xx`   |
| `/api/auth/me`, `/api/orders`, `/api/receipts/*`, `/api/admin/orders`, `/__test/*` | `no-store`                            | `staleTime: 0` (no background polling)                                                                       |

- **Never cached:** reserve/checkout mutations, any stock figure used to decide a sale, orders, payments, My Purchases, receipts, gift claims, admin endpoints, or any authenticated response.
- **Future caching design:** At scale, add a **1–2 second CDN/edge micro-cache** on anonymous `GET /api/offers` (and split anonymous stock counts from personalized `myUsage` / `reserved_by_me` on offer detail), keyed on normalized query parameters with **TTL-only invalidation** (never event-driven invalidation under high write churn). Every write path continues to hit PostgreSQL directly.
- **Trade-off accepted:** Uncached catalog and 2s offer-detail polling hit Postgres directly in v1, which is trivial for local/demo concurrency and straightforward to front with CDN micro-caching before launch.

---

### D7 — Data Store & Consistency Guarantees (Single PostgreSQL 16 Primary)

- **Options considered:**
  1. Primary + read replica split in v1 (adds replication lag edge cases for read-your-writes and extra container setup).
  2. Postgres + Redis for sessions/inventory (two failure domains, consistency gap).
  3. **Single PostgreSQL 16 primary for all domain state and sessions.**
- **Choice:** Single PostgreSQL 16 primary (`postgres:16-alpine`).
- **How it works in DropVault:**
  - Full ACID durability (`synchronous_commit = on` default), `READ COMMITTED` with `EvalPlanQual` re-evaluation, ordered `FOR UPDATE [SKIP LOCKED]` row locks, and declarative `PRIMARY KEY`, `UNIQUE`, `FOREIGN KEY`, and `CHECK` invariants (`db/migrations/0001_init.sql`).
  - Immediate read-your-writes across reserve → checkout → webhook → order status → receipt → Back Office reconciliation (no replica lag).
  - Sessions live in `sessions` (SHA-256 token hash PK) so revoking a session or resetting the DB is transactional and requires zero extra services.
- **Trade-off accepted:** Vertical ceiling of a single primary until read traffic is offloaded to CDN micro-caches and read replicas (see Scale KPI below).

---

## Part 2 — Engineering KPIs

### KPI Overview

| KPI                           | Type           | Target / Definition                                                                                  | Verification Method                                                                      |
| ----------------------------- | -------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **1. No oversell (pooled)**   | Automated      | 500 concurrent reserves vs 50 stock → exact 50 winners, 0 oversell, 0 `5xx`                          | `tests/proof/01-no-oversell-pooled.proof.ts` (`./scripts/verify.sh`)                     |
| **2a. One winner / serial**   | Automated      | 50 concurrent players contesting serial `#7` → exact 1 winner, 49 `SERIAL_TAKEN`                     | `tests/proof/02-serial-and-limit.proof.ts` (`./scripts/verify.sh`)                       |
| **2b. Per-player limit**      | Automated      | 20+20 parallel reserves (limit 2) → 2 sold; same-key replay → 1 held                                 | `tests/proof/02-serial-and-limit.proof.ts` (`./scripts/verify.sh`)                       |
| **3. Webhook correctness**    | Automated      | 3× succeeded (2 parallel) + late failed → 1 confirmed; tampered → `401`                              | `tests/proof/03-webhook-correctness.proof.ts` + `webhooks-refunds.int.test.ts`           |
| **4. Expiry correctness**     | Automated      | Clock advance `TTL + 1s` releases holds, blocks late checkout (`409`), and auto-refunds late payment | `tests/proof/04-expiry.proof.ts` + `orders-gifts-admin-testcontrols.int.test.ts` (gifts) |
| **Time to first run**         | Operational    | Clean checkout → running, verified stack in `< 10 min` (2 commands)                                  | Clean-room cold build + `./scripts/verify.sh`                                            |
| **Caching**                   | Written        | Explicit cache keys, TTL-only invalidation, strict never-cache list                                  | Defined below & aligned with D6                                                          |
| **Latency**                   | Written        | Catalog p95 `< 80ms`; Reserve p95 `< 100ms` (bounded by `503` on saturation)                         | Targets & threats analyzed below                                                         |
| **Security**                  | Code + Written | AuthN/AuthZ, HMAC, scrypt, token hashing in v1 + pre-prod hardening plan                             | Verified in code + integration tests; pre-prod list below                                |
| **Scale**                     | Written        | 300k concurrent players in 10s for 10k-unit drop on AWS                                              | Bottleneck order, redesign & AWS architecture below                                      |
| **Own KPI: Zero Stock Drift** | Code + Ops     | `reconciliation_drift_offers = 0` continuously across all active drops                               | `computeOfferStockSnapshot` (`REPEATABLE READ`), Back Office badge, proof tests          |

---

### Caching (Written KPI)

- **What would be cached (production):**
  - Static SPA bundles (`/assets/*`) indefinitely via content-hashed URLs; `GET /api/games` for `5 min`.
  - Anonymous `GET /api/offers` catalog pages for **1–2 seconds** at CDN/edge.
  - Anonymous numbered availability snapshots (compact serial bitmask/paged state separated from user-specific `myUsage` / `reserved_by_me`) for **1 second** at CDN/edge.
- **Exact cache key format:**
  - Catalog: `v1:catalog:q=<norm_q>&game=<sorted_slugs>&cat=<sorted_cats>&state=<sorted_states>&min=<cents>&max=<cents>&from=<iso_min>&to=<iso_min>&sort=<sort>&p=<page>&ps=<pageSize>` (timestamps rounded to the minute to prevent key explosion).
  - Stock snapshot: `v1:offer-stock:<offerId>`.
- **Invalidation strategy:** **TTL-only (`max-age=1, stale-while-revalidate=1`)**. Never use write-triggered cache purges during a live drop — hundreds of reservations per second would turn invalidation into a write-amplification storm.
- **Never cached:** `POST /api/offers/:id/reserve`, `POST /api/orders/:id/checkout`, `POST /api/webhooks/payments`, `POST /api/gifts/claim`, any stock read that participates in a sale decision, `/api/auth/me`, `/api/orders*`, `/api/receipts/*`, `/api/admin/*`, and any response carrying a `Cookie` or `Set-Cookie`.

---

### Latency (Written KPI)

| Endpoint                       | p50 Target | p95 Target | p99 Target | Hard Saturation Bound                                                     |
| ------------------------------ | ---------- | ---------- | ---------- | ------------------------------------------------------------------------- |
| `GET /api/offers` (Catalog)    | `< 25 ms`  | `< 80 ms`  | `< 180 ms` | `statement_timeout = 5s` → `503 SERVER_BUSY`                              |
| `POST /api/offers/:id/reserve` | `< 30 ms`  | `< 100 ms` | `< 250 ms` | `lock_timeout = 3s`, `statement_timeout = 5s`, pool acquire `10s` → `503` |

- **What threatens Catalog latency in this codebase:**
  1. `ILIKE '%...%'` searches on `offers.title`, `offers.description`, and `games.name` (`apps/api/src/routes/catalog.ts`) trigger sequential scans without `pg_trgm` GIN indexes once catalog size grows into tens of thousands of offers.
  2. Uncached 2-second polling from thousands of browsers hitting `GET /api/offers/:id` directly exhausts the 20-connection pool.
  3. On large numbered drops (e.g., 10,000 serials), `GET /api/offers/:id` joins and serializes all `units` rows on every poll, inflating DB I/O, JSON serialization, and network transfer.
- **What threatens Reserve latency in this codebase:**
  1. **Hot-row lock queue** on a single pooled `offers` row: every concurrent reserve waits behind the active row lock holder, so tail latency grows linearly with arrival burst depth until `lock_timeout=3000` trips `55P03` → `503 SERVER_BUSY`.
  2. **Connection pool queuing (`DB_POOL_MAX=20`):** slow reads or large burst arrivals compete with short reserve transactions for the same 20 connections.
  3. **Sweeper overlap:** `ReservationSweeper` releasing expired orders for the same offer contends briefly on `offers` / `units` rows (mitigated by per-order short transactions and `SKIP LOCKED`).

---

### Security (Code + Written KPI)

#### Implemented in v1 (Verified in Code)

- **Password hashing (`apps/api/src/auth/password.ts`, `apps/api/src/routes/auth.ts`):** `node:crypto` `scrypt` (`N=16384, r=8, p=1, keylen=64`, 16-byte random salt); `verifyPassword` bounds `N/r/p` and `128*N*r <= 64 MiB` against parameter DoS, compares with `timingSafeEqual`, and runs a dummy scrypt verification (`DUMMY_SCRYPT_HASH`) on unknown usernames to keep login timing uniform.
- **Sessions & cookies (`apps/api/src/auth/sessions.ts`, `apps/api/src/routes/auth.ts`):** 32-byte random opaque token stored only as its SHA-256 digest in `sessions`; `dv_session` cookie sets `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` whenever `APP_ENV === 'production'` or `PUBLIC_APP_URL` starts with `https://`; previous session token is deleted and rotated on login.
- **Server-side authorization & anti-enumeration (`apps/api/src/auth/middleware.ts`, `apps/api/src/routes/orders.ts`, `apps/api/src/routes/admin.ts`):** all `/api/admin/*` routes enforce `requireRole('admin')` (`401`/`403`); player orders and receipts scope strictly to the authenticated viewer (`buyer_id` or confirmed `recipient_id`) and return `404 NOT_FOUND` (never `403`) on unauthorized IDs so players cannot enumerate other players' orders or receipts.
- **Unguessable IDs & gift tokens (`apps/api/src/routes/webhooks.ts`, `apps/api/src/routes/orders.ts`, `apps/api/src/http/server.ts`, `apps/web/index.html`):** receipt IDs are `'rcpt_' + base64url(16 random bytes)` (128-bit entropy); gift tokens are 32 random bytes (256-bit entropy), SHA-256 hashed at rest, expiring, single-use, and recipient-bound inside the atomic `UPDATE gift_claims ... FROM orders ... WHERE o.recipient_id = $3`; both the `/gift/*` SPA fallback header and `<meta name="referrer" content="no-referrer" />` enforce `Referrer-Policy: no-referrer`.
- **Webhook & checkout integrity (`apps/api/src/payments/signing.ts`, `apps/api/src/routes/webhooks.ts`):** HMAC-SHA256 over raw body (`X-Signature`), `timingSafeEqual`, 5-minute real wall-clock replay window; HMAC-signed checkout redirect URLs (`signCheckoutPayUrl`); `X-API-Key` header required on `payments-mock` `/refunds` and `/simulate`.
- **Config, validation & logging hygiene (`apps/api/src/config.ts`, `apps/payments-mock/src/config.ts`, `apps/api/src/http/server.ts`, `apps/api/src/routes/webhooks.ts`, `scripts/bootstrap.sh`):** strict Zod schemas on all inputs and startup env vars; API refuses to boot if `TEST_CONTROLS=true` when `APP_ENV=production` and `payments-mock` refuses to boot when `APP_ENV=production`; `pino` redacts `authorization`, `cookie`, `referer`, `x-test-token`, `x-api-key`, `set-cookie`, and `*.password`, omits `req.headers` on HTTP access logs, scrubs raw `/gift/<token>` paths from HTTP request URLs, and omits raw `claimUrl` from `gift.link_issued` logs when `APP_ENV=production`; `.env` is git-ignored (`chmod 600`) and generated locally with independent random secrets.

#### Before Production (Hardening Plan)

- **Transport & CSRF:** terminate TLS at the edge with HSTS (the API already sets `Secure` unconditionally when `APP_ENV=production`); enforce strict `Origin` / `Sec-Fetch-Site` checks (or synchronizer CSRF token) on all mutating routes.
- **Rate limiting & anti-bot:** enforce tiered per-IP, per-account, and per-offer rate limits, login brute-force lockout/backoff on `/api/auth/login`, bot detection / proof-of-work or CAPTCHA at drop open, and gift-hold caps (see F4).
- **Gift delivery:** replace `gift.link_issued` log output with an authenticated transactional email/push service so raw bearer claim tokens never enter centralized logs.
- **Secrets & runtime hardening:** store secrets in AWS Secrets Manager / KMS with automated rotation; build a slim production container stage (no `devDependencies`, read-only root filesystem, dropped Linux capabilities).
- **HTTP & DB defense-in-depth:** add strict `Content-Security-Policy` headers, `pg_trgm` indexes with search length/cost bounds, and append-only tamper-evident audit logs for admin mutations.

---

### Scale (Written KPI — 300,000 Concurrent Players in 10 Seconds, 10,000-Unit Drop)

**Workload profile:** 300,000 players opening the store in 10 seconds generates ~30,000 req/s on initial page + API load, and up to 150,000 req/s if all 300,000 browsers poll `GET /api/offers/:id` every 2 seconds, followed by a concentrated spike of reserve attempts for 10,000 units.

#### What Breaks First (In Order)

1. **API ingress & uncached read path:** A single Fastify instance and 20-connection Postgres pool saturate immediately under 30k–150k read req/s, returning `503 SERVER_BUSY`. For a 10,000-unit numbered drop, returning all 10k `units` rows per 2-second poll blows up DB CPU, JSON serialization, and egress bandwidth.
2. **Single-row lock contention on `offers` (pooled drops):** Even with reads offloaded, 300k reserve requests locking one `offers` row (~1–2 ms lock hold → ~500–1,000 tx/s ceiling) form a massive lock queue and time out at `lock_timeout=3s` (`55P03`).
3. **Co-located background workers:** Scaling `api` horizontally to dozens of replicas causes every replica to run `ReservationSweeper` and `RefundWorker`, multiplying idle polling and competing with checkout traffic for DB connections.

#### What We Would Change

1. **Edge offload & compact stock views:** Serve the SPA and 1–2s micro-cached anonymous catalog/stock snapshots from CDN, backed by Postgres read replicas (keeping writes strictly on the primary). For 10,000-serial numbered drops, split immutable offer metadata from a compact bitmask/paged availability endpoint cached 1s at the edge (or fan out stock deltas over SSE/WebSockets).
2. **Admission control (Virtual Waiting Room):** Place a token-gated waiting room in front of drop open that admits players into the reserve path at a controlled rate (e.g., 1,000–2,000 players/s) using short-lived signed admission tokens, shedding excess and bot traffic at the edge before it touches origin.
3. **Write-path sharding / pre-filtering:** For pooled drops, shard hot inventory across `K` buckets (`offer_stock_shards (offer_id, shard_id, available_count CHECK (available_count >= 0))`, e.g., `K = 16–32` hashed by `buyer_id` with overflow fallback) or place an atomic Redis reservation pre-filter (Lua `DECR` gate) ahead of Postgres confirmation, eliminating single-row serialization. Numbered drops already shard across 10k `units` rows (`SKIP LOCKED` for "any available", fast-fail on taken serials).
4. **Decoupled async pipelines:** Verify webhook HMAC at the API edge and enqueue valid payloads to a durable queue for idempotent consumer workers; extract `ReservationSweeper` and `RefundWorker` into dedicated worker services.

#### AWS Services Mapping

- **Edge & Admission:** Amazon CloudFront + AWS WAF (rate-based rules & Bot Control) + CloudFront Functions (waiting-room token check) + Application Load Balancer (ALB).
- **Compute:** Amazon ECS on Fargate (or EKS) split into independently autoscaled services: stateless `api`, `webhook-consumers`, and `sweeper/refund-worker`.
- **Waiting Room & Micro-Cache:** Amazon ElastiCache for Redis (waiting-room queue, rate limits, optional pooled pre-filter).
- **Database & Pooling:** Amazon Aurora PostgreSQL (Multi-AZ primary for strongly consistent writes + Read Replicas for catalog reads) behind **Amazon RDS Proxy** to multiplex connections across ECS tasks.
- **Messaging, Secrets & Observability:** Amazon SQS (with DLQs for webhooks and refund retries), AWS Secrets Manager + KMS, CloudWatch + OpenTelemetry tracing.

---

### Our Own Live-Drop KPI — Zero Inventory Reconciliation Drift

- **Metric:** `reconciliation_drift_offers` = count of active offers where `computeOfferStockSnapshot().invariants.ok === false`.
- **Target:** **`0` continuously** (`100%` of live drops reconciled with zero diffs).
- **Why it matters:** Under extreme concurrency, retries, partial rollbacks, expiry sweeps, and late webhooks, subtle bugs can cause denormalized counters (`offers.available_count / reserved_count / sold_count`) to drift from ledger truth (`orders`, `units`, `player_offer_usage`) without immediately violating a single-row `CHECK` constraint. Detecting drift early stops overselling or locked-up phantom stock before players feel it.
- **How it is checked:** DropVault already runs a single-snapshot `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` audit (`computeOfferStockSnapshot` in `apps/api/src/services/invariants.ts`) comparing `offers` counters against `orders`, `player_offer_usage` (including per-player limit violations), and `units` (including `units.status` vs `orders.status` consistency). It powers the Back Office live stock reconciliation badge (`GET /api/admin/offers/:id/stock` → `Reconciled` vs `Inventory drift detected`) and is asserted in every proof test via `GET /__test/invariants/:offerId`. In production, a scheduled monitor would execute this query every 60 seconds across all active drops, page on-call on any non-zero diff, and automatically pause the affected drop.

---

## Part 3 — Failure-Modes Register (F1–F12)

| ID  | Failure Mode                                                             | Status in v1           | Mitigation / Resolution                                                                                                                           |
| --- | ------------------------------------------------------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Buyer cannot see late-refunded gift; recipient sees unconfirmed gift     | Fixed                  | Viewer-shaped `My orders` query (`routes/orders.ts`): buyer sees payment/refund/claim state (no QR); recipient sees confirmed gifts only.         |
| F2  | Wrong player clicks gift link and consumes/burns the token               | Fixed (impossible)     | `o.recipient_id = $3` enforced inside atomic `UPDATE gift_claims ... WHERE`; wrong player gets `404 GIFT_LINK_INVALID`, row untouched.            |
| F3  | Rightful recipient loses claim on login redirect or React StrictMode     | Fixed                  | Explicit **Open gift** button mutation (never `useEffect`); `/login?next=/gift/<token>` preserves token; reopen returns `409 ALREADY_CLAIMED`.    |
| F4  | **Gift-hold griefing** (attacker holds gifts for victim's limit for 7m)  | Accepted (v1 gap)      | Documented trade-off in v1; pre-prod fix: per-buyer rate limits, max 1 unpaid gift hold per buyer per offer, bot/CAPTCHA checks.                  |
| F5  | 20-conn Postgres pool throws `500` under 500 parallel requests           | Fixed                  | `connectionTimeoutMillis=10s`, `lock_timeout=3s`, `statement_timeout=5s` map to `503 SERVER_BUSY` + `Retry-After: 1`; proof tests assert 0 `5xx`. |
| F6  | Pool deadlock between outbound provider HTTP call & inbound webhook      | Fixed (by invariant)   | Zero external I/O inside DB tx or pool checkout; checkout signs `payUrl` locally; `RefundWorker` calls provider outside DB connection.            |
| F7  | Reverse-proxy (`nginx`) connection cap causing `502` on 500-way burst    | Fixed                  | Removed `nginx`; Fastify serves built SPA via `@fastify/static`; `proof-tests` hit `http://api:3000` directly.                                    |
| F8  | First-time player firing 20 parallel reserves races on missing usage row | Fixed                  | Single-statement `INSERT INTO player_offer_usage ... ON CONFLICT DO UPDATE ... WHERE held + purchased + EXCLUDED.held <= limit`.                  |
| F9  | Double-click on checkout triggers `23505` unique violation (`500`)       | Fixed                  | `INSERT INTO payments ... ON CONFLICT (order_id) DO NOTHING` returns existing pending payment and signed `payUrl`.                                |
| F10 | Double-click on reserve creates two separate holds                       | Fixed                  | Required `Idempotency-Key` UUID header + `UNIQUE (buyer_id, idempotency_key)` returns existing order; UI disables button while pending.           |
| F11 | Forced test sweep joins stale in-flight tick or skips locked row         | Fixed                  | `ReservationSweeper.sweepNow()` awaits any in-flight tick, then runs a fresh pass with latest `clock.now()` and `FOR UPDATE` (no `SKIP LOCKED`).  |
| F12 | Test clock advance/reset colliding with active manual demo traffic       | Contained & documented | Single `clock.now()` per unit of work; real wall-clock skew on webhooks; `WARN` log on advance/reset; run `verify.sh` outside demos.              |

> **Note on expired unclaimed gift links:** An expired gift claim link is strictly a delivery event. Ownership, offer stock, and the recipient's per-player limit do **not** revert — the confirmed item remains in the recipient's **My Purchases**, while the buyer sees `link_expired`. Link re-send is intentionally omitted in v1 because raw claim tokens are never stored (only their SHA-256 hash).

### Deferred Non-Blocking Risks & v1 Trade-Offs (Final Audit)

The following non-blocking risks were surfaced during the final adversarial review and test audit. None violate DropVault's core inventory, payment, or security invariants, and each requires schema changes, larger refactors, or intentional v2 scope rather than a quick patch:

| ID  | Priority | Criticality | Area & Location                                                                                                         | Risk / Limitation                                                                                                                                                                                                                                                                                | v1 Decision & v2 Path                                                                                                                                                 |
| --- | -------- | ----------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | P2       | Medium      | Refund worker (`apps/api/src/jobs/refunds.ts`)                                                                          | `processPendingOnce()` queries `ORDER BY updated_at ASC LIMIT 50` every 1s with no backoff or dead-lettering; 50 persistently failing provider refunds would starve #51+.                                                                                                                        | Accepted in v1 (mock provider does not permanently fail valid refunds). In v2, add `refund_attempts`, `next_retry_at` exponential backoff, and dead-lettering.        |
| R2  | P2       | Medium      | Offer-detail reads & `SKIP LOCKED` (`apps/api/src/routes/catalog.ts`, `services/inventory.ts`)                          | `GET /api/offers/:id` runs 3 separate reads (counts vs unit grid can differ by 1 until next 2s poll); numbered "any available" `SKIP LOCKED` can return transient `409 SOLD_OUT` if another tx locks the last free serial then rolls back.                                                       | Accepted in v1 to keep hot reads and concurrent numbered holds fast without increasing lock/pool hold times; zero oversell risk (Back Office uses `REPEATABLE READ`). |
| R3  | P2       | Medium      | Pre-prod hardening (`apps/api/src/routes/auth.ts`, `services/inventory.ts`, `Dockerfile`)                               | No `Origin`/`Sec-Fetch-Site` CSRF check beyond `SameSite=Lax`, no rate limiting / login lockout, 7m gift-hold griefing (`F4`), and demo image keeps `devDependencies` for `proof-tests`.                                                                                                         | Explicitly scoped to _Before Production_ (see Security KPI above); multi-stage slim prod target and edge WAF/rate limits planned for v2.                              |
| R4  | P2       | Medium      | Back Office Orders filter (`apps/web/src/pages/admin/AdminOrdersPage.tsx`)                                              | Offer filter dropdown loads `page: 1, pageSize: 100` (`CatalogQuery` max), omitting 50+ oldest seeded offers from dropdown selection (deep-link from Live Stock still works).                                                                                                                    | Accepted in v1; in v2 replace with a server-backed searchable combobox or dedicated lightweight `/api/admin/offers/options` endpoint.                                 |
| R5  | P2       | Medium      | Large numbered serial grid (`apps/web/src/components/SerialPicker.tsx`)                                                 | Unvirtualized DOM grid is smooth for seeded drops (up to 300 serials), but `AdminCreateDropPage` allows up to 10,000 serials, which would mount 10k buttons per 2s poll.                                                                                                                         | Accepted in v1; in v2 pair UI virtualization with a compact paged/bitmask availability endpoint (see Scale KPI).                                                      |
| R6  | P2       | Medium      | Proof suite scope & DB growth (`tests/proof/01`–`04`)                                                                   | `04-expiry.proof.ts` covers pooled reservation expiry (gift-link & numbered-serial expiry are proven in `apps/api/test/*.int.test.ts`); each `verify.sh` run appends 5 proof drops and ~555 ephemeral users to live DB.                                                                          | Accepted in v1 to keep black-box proof tests fast and side-effect-free on seeded drops; run `pnpm seed -- --reset` to restore clean 150-offer demo state.             |
| R7  | P2       | Medium      | Fault-injection test depth (`apps/api/test/pool.int.test.ts`, `webhooks-refunds.int.test.ts`)                           | Pool acquire timeout → `503 SERVER_BUSY` is unit-tested with synthetic errors (not real `pg-pool` exhaustion); `RefundWorker` provider-failure retry uses mocked `pg.Pool`; sweeper-vs-webhook race at exact `expires_at` is not directly integration-tested.                                    | Accepted in v1 (core lock ordering, `55P03`/`57014`, and live auto-refund are proven); add real-pool exhaustion and deterministic race barriers in v2.                |
| R8  | P3       | Low         | Session retention & missing migrations dir (`0001_init.sql`, `auth/sessions.ts`, `db/migrate.ts`)                       | Expired `sessions` rows are filtered at read time (`expires_at > $2`) but never pruned; `runMigrations()` returns `[]` on `ENOENT` (tested contract in `migrate.int.test.ts`).                                                                                                                   | Accepted in v1 (`seed --reset` clears sessions; `Dockerfile` bundles `db/migrations`); add batched session cleanup and strict prod migration-dir check in v2.         |
| R9  | P3       | Low         | Minor UI ergonomics & a11y (`MyPurchasesPage.tsx`, `OfferDetailPage.tsx`, `CatalogPage.tsx`, `DateTimeRangeFilter.tsx`) | `/orders` countdown does not auto-refetch on hold expiry until refresh/click-through; quantity input snaps empty to `1`; price filters fire per keystroke; `DateTimeRangeFilter` label is not linked via `aria-describedby`.                                                                     | Accepted in v1 to avoid churning tested UI selectors; zero functional or invariant impact.                                                                            |
| R10 | P3       | Low         | Minor test determinism & secondary RTL branches (`webhooks-refunds.int.test.ts`, `apps/web/test/*`)                     | One 10ms DB poll loop in `webhooks-refunds.int.test.ts` (vs `refundWorker.stop()`), two live-clock `'05:00'` countdown assertions without fake timers, and secondary UI error branches (`CatalogPage` error alert, `OfferDetailPage` `ended`/`409` banners, `OrderDetailPage` checkout failure). | Accepted in v1 (all 255 workspace tests pass cleanly); low flake risk.                                                                                                |

---

## Part 4 — Proposed Back-Office Capability: "Pause Drop" (v2 Design)

> **Proposed for v2 — design specification only (not implemented in v1; no stubbed UI).**

### Why an Operator Needs It

During a live drop, an operator may spot a misconfigured price, a bot wave, or a payment-provider outage and need to halt new reservations immediately without deleting the offer, losing audit history, or breaking players already completing checkout.

### Schema & Derived State

- Add nullable `paused_at timestamptz` and optional `pause_reason text` columns to `offers`.
- Extend `deriveDropState` (`apps/api/src/routes/catalog.ts`) with precedence:
  `upcoming` (`now < opens_at`) → `ended` (`now >= ends_at`) → **`paused`** (`paused_at IS NOT NULL`) → `sold_out` (`available_count = 0`) → `live`.

### Behavioral Rules (Protecting Invariants & In-Flight Buyers)

- **New reservations blocked atomically:** Add `AND paused_at IS NULL` to the conditional `UPDATE offers` guard in `reserveOffer()`. If paused, reject cleanly with `409 DROP_PAUSED` — zero stock or usage mutation.
- **In-flight holds & webhooks unaffected:** Pausing does **not** cancel existing `reserved` orders. Players already on the checkout page can finish paying; verified webhooks still confirm orders or auto-refund late payments normally; unpaid holds continue expiring back to `available_count` via `ReservationSweeper`.
- **Idempotent admin endpoints:**
  - `POST /api/admin/offers/:id/pause` (body `{ reason?: string }`, `requireRole('admin')`) sets `paused_at = COALESCE(paused_at, $now)` and `pause_reason` and logs `event: "admin.offer_paused"`.
  - `POST /api/admin/offers/:id/unpause` (`requireRole('admin')`) clears `paused_at = NULL`, `pause_reason = NULL`, logs `event: "admin.offer_unpaused"`, and immediately resumes reservations if `now < ends_at` and `available_count > 0`.

---

## Part 5 — AI Workflow

### Tooling & Setup

DropVault was built using **Antigravity (Gemini)** (permitted alternative to Claude) with [`AGENTS.md`](./AGENTS.md) acting as the single source of truth for non-negotiable invariants, global lock order, config rules, and Definition of Done. [`CLAUDE.md`](./CLAUDE.md) points directly to `@AGENTS.md`. The verify skill lives in [`.agents/skills/verify-dropvault/SKILL.md`](./.agents/skills/verify-dropvault/SKILL.md) (mirrored in [`.claude/skills/verify-dropvault/SKILL.md`](./.claude/skills/verify-dropvault/SKILL.md)), and both invoke `./scripts/verify.sh` so the two entry points cannot drift.

### How We Directed the AI

We used a structured **Plan → Grill → Stepwise Execution → Adversarial Review & Test Audit** loop:

1. **Plan & Grill first:** Resolved D1–D7, the relational schema, and deterministic test controls in a written plan, then ran an interactive `/grill-me` failure-modes review that surfaced F1, F3, F9, and F11 before any production code was written.
2. **Scoped stepwise execution:** Executed in 9 self-contained prompts (Steps 1–9), each committing small conventional commits with `pnpm typecheck && pnpm build && pnpm test && pnpm format:check` verified at every boundary.
3. **Adversarial reviews & test audits:** After major slices (Steps 3, 5, 7, and 8), ran skeptical code reviews and test audits to catch concurrency, snapshot, and UI edge cases before advancing. Every main prompt is recorded verbatim in chronological order in [`AI_LOG.md`](./AI_LOG.md).

### Concrete Cases Where AI Was Wrong & How We Caught Them

- **Split-snapshot admin stock & reconciliation (`36f1207`):** In Step 4, the AI implemented `GET /api/admin/offers/:id/stock` by reading `offers` counters/`dropState` in one query in `apps/api/src/routes/admin.ts` and then calling `computeOfferInvariants()` in a second `REPEATABLE READ READ ONLY` transaction. Under concurrent reservations between those two snapshots, the returned counters and `reconcile` payload could disagree with each other. Caught during the Step 5 adversarial review; fixed by unifying both into a single `REPEATABLE READ READ ONLY` snapshot (`computeOfferStockSnapshot` in `apps/api/src/services/invariants.ts`) with a concurrency regression test.
- **Portal-less date-time popover clipped by Mantine `Card` (`98f6d12`):** In Step 7, the AI set `withinPortal={false}` on `DateTimeRangeFilter` so Testing Library queries could locate the dropdown inside the local DOM subtree. Because Mantine's `Card` (`DvCard`) applies `overflow: hidden`, the popover was silently clipped in real browsers while every jsdom test passed. Caught during the Step 7 adversarial review; fixed with `withinPortal={true}` and a DOM containment regression test asserting the popover mounts outside the `Card`.
- **Fallback 2s polling of up to 10,000 serials on admin live stock (`cd34134`):** In Step 8, `AdminLiveStockPage` reused `useOfferQuery` (which defaults to 2-second polling) solely to fetch static metadata for deep-linked offers, inadvertently polling full `units` arrays every 2 seconds alongside `/api/admin/offers/:id/stock`. Caught during the Step 8 adversarial review and fixed by passing `{ refetchInterval: false }` (and terminating stock polling on `4xx` errors).

---

## Part 6 — Round 2 Final Audit Recommendations (Deferred Polish)

The Round 2 adversarial review and test audit found **zero blockers** and **zero new architectural risks**. The following low-risk polish recommendations were deferred rather than churning the verified submission build:

| #   | Priority | Criticality | Location                                                                                                                       | Recommendation                                                                                                                                                                                                                                                           |
| --- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | P2       | Low         | `AI_LOG.md` (line 4684)                                                                                                        | Replace the stray 23-character clipboard string re-introduced verbatim by appending the Round 1 fix prompt with `[REDACTED]` so automated secret/token scans stay completely clean.                                                                                      |
| 2   | P3       | Low         | `compose.yaml` (`services.api.environment`)                                                                                    | Forward `DB_POOL_MAX: ${DB_POOL_MAX:-20}` into the `api` container so editing `DB_POOL_MAX` in `.env` applies consistently in Docker Compose as well as host `pnpm dev` (Compose currently uses the schema default `20`).                                                |
| 3   | P3       | Low         | `apps/api/src/jobs/sweeper.ts`, `apps/api/test/sweeper.test.ts`                                                                | Guard post-`stop()` calls (`if (this.stopping)` at the top of `runSweep()`, `tick()`, and `sweepNow()`, plus `while (this.inFlight)` in `stop()`), and add a unit test verifying `start()` after `stop()` clears `stopping`.                                             |
| 4   | P3       | Low         | `apps/api/test/helpers/db-env.ts`, `apps/api/test/health.test.ts`, `inventory-reserve-checkout.int.test.ts`, `apps/web/test/*` | Clarify the `health.test.ts` local DB-skip label, trim `DATABASE_URL` and accept `CI=1` in `db-env.ts`, call `unmount()` before `qc.clear()` in web fake-timer `finally` blocks, and optionally run multi-pair `[1,2]`/`[2,1]` rounds to raise lock-overlap probability. |
