import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Writable } from 'node:stream';
import {
  AdminOrdersResponse,
  CheckoutResponse,
  ErrorBody,
  ErrorCode,
  OfferInvariantsResponse,
  OfferSummaryDto,
  PayStatus,
  ReserveOrderResponse,
  WebhookAckResponse,
  WebhookEventResult,
  WebhookEventType,
} from '@dropvault/shared';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE_NAME } from '../src/auth/sessions.js';
import { ControllableClock, type Clock } from '../src/clock.js';
import type { AppConfig } from '../src/config.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPool } from '../src/db/pool.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer, getServerWorkers } from '../src/http/server.js';
import type { RefundProviderClient } from '../src/jobs/refunds.js';
import { ReservationSweeper } from '../src/jobs/sweeper.js';
import { signWebhookHeader } from '../src/payments/signing.js';
import { computeOfferInvariants } from '../src/services/invariants.js';
import { getTestDatabaseUrl } from './helpers/db-env.js';

const databaseUrl = getTestDatabaseUrl('webhooks-refunds.int.test.ts');

const WEBHOOK_SECRET = 'a'.repeat(32);
const TEST_TOKEN = 'c'.repeat(32);

function makeConfig(dbUrl: string, overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    APP_ENV: 'local',
    PORT: 3000,
    DATABASE_URL: dbUrl,
    DB_POOL_MAX: 20,
    LOG_LEVEL: 'silent',
    PUBLIC_APP_URL: 'http://localhost:5173',
    PAYMENTS_PUBLIC_URL: 'http://localhost:4000',
    PAYMENTS_INTERNAL_URL: 'http://localhost:4000',
    WEBHOOK_SECRET,
    PROVIDER_API_KEY: 'b'.repeat(32),
    TEST_CONTROLS: true,
    TEST_CONTROL_TOKEN: TEST_TOKEN,
    RESERVATION_TTL_SECONDS: 420,
    GIFT_CLAIM_TTL_HOURS: 72,
    SESSION_TTL_HOURS: 24,
    ...overrides,
  };
}

function extractSessionCookie(setCookie: string | string[] | undefined): string {
  const cookieStr = Array.isArray(setCookie) ? setCookie[0]! : String(setCookie);
  return cookieStr.split(';')[0]!.split('=')[1]!;
}

describe.skipIf(!databaseUrl)('Webhooks & auto-refund integration', () => {
  const suffix = randomUUID().replace(/-/g, '');
  const dbName = `dropvault_wh_${suffix}`;
  const migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations');
  let adminPool: pg.Pool;
  let pool: pg.Pool;
  let dbUrl: string;
  const createdOfferIds: string[] = [];

  beforeAll(async () => {
    adminPool = new pg.Pool({ connectionString: databaseUrl });
    await adminPool.query(`CREATE DATABASE "${dbName}"`);
    const url = new URL(databaseUrl!);
    url.pathname = `/${dbName}`;
    dbUrl = url.toString();

    pool = createPool({ DATABASE_URL: dbUrl, DB_POOL_MAX: 20 });
    await runMigrations(pool, migrationsDir);
    await seedDatabase(pool, new ControllableClock());
  });

  afterEach(async () => {
    if (createdOfferIds.length === 0) return;
    const ids = createdOfferIds.splice(0);
    await pool.query(
      `DELETE FROM webhook_events WHERE payment_id IN (SELECT p.id FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.offer_id = ANY($1::uuid[]))`,
      [ids],
    );
    await pool.query(
      `DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE offer_id = ANY($1::uuid[]))`,
      [ids],
    );
    await pool.query(
      `DELETE FROM gift_claims WHERE order_id IN (SELECT id FROM orders WHERE offer_id = ANY($1::uuid[]))`,
      [ids],
    );
    await pool.query('DELETE FROM units WHERE offer_id = ANY($1::uuid[])', [ids]);
    await pool.query('DELETE FROM player_offer_usage WHERE offer_id = ANY($1::uuid[])', [ids]);
    await pool.query('DELETE FROM orders WHERE offer_id = ANY($1::uuid[])', [ids]);
    await pool.query('DELETE FROM offers WHERE id = ANY($1::uuid[])', [ids]);
  });

  afterAll(async () => {
    await pool?.end().catch(() => {});
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
      await adminPool.end().catch(() => {});
    }
  });

  async function login(app: ReturnType<typeof buildServer>, username: string, password: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username, password },
    });
    expect(res.statusCode).toBe(200);
    return extractSessionCookie(res.headers['set-cookie']);
  }

  async function createLiveNumberedOffer(
    app: ReturnType<typeof buildServer>,
    adminCookie: string,
    clock: Clock,
    totalStock = 5,
  ) {
    const gameId = (await pool.query<{ id: string }>('SELECT id FROM games LIMIT 1')).rows[0]!.id;
    const nowMs = clock.now().getTime();
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/offers',
      cookies: { [SESSION_COOKIE_NAME]: adminCookie },
      payload: {
        gameId,
        title: `Webhook Test Drop ${randomUUID().slice(0, 8)}`,
        description: 'Numbered drop',
        category: 'skin',
        priceCents: 2500,
        stockType: 'numbered',
        totalStock,
        perPlayerLimit: 5,
        opensAt: new Date(nowMs - 60_000).toISOString(),
        endsAt: new Date(nowMs + 3_600_000).toISOString(),
      },
    });
    expect(res.statusCode).toBe(201);
    const created = OfferSummaryDto.parse(res.json());
    createdOfferIds.push(created.id);
    return created;
  }

  function sendSignedWebhook(
    app: ReturnType<typeof buildServer>,
    body: {
      eventId: string;
      type: WebhookEventType;
      paymentId: string;
      amountCents: number;
    },
    wallSec = Math.floor(Date.now() / 1000),
  ) {
    const raw = JSON.stringify(body);
    const sig = signWebhookHeader(WEBHOOK_SECRET, raw, wallSec);
    return app.inject({
      method: 'POST',
      url: '/api/webhooks/payments',
      headers: {
        'content-type': 'application/json',
        'x-signature': sig,
      },
      payload: raw,
    });
  }

  it('rejects invalid/missing/tampered/stale webhook signatures with 401 and zero DB writes', async () => {
    const clock = new ControllableClock();
    const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const offer = await createLiveNumberedOffer(app, adminCookie, clock);

      const reserveRes = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { serials: [1] },
      });
      const order = ReserveOrderResponse.parse(reserveRes.json());

      const checkoutRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${order.orderId}/checkout`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
      });
      const payment = CheckoutResponse.parse(checkoutRes.json());

      const validBody = JSON.stringify({
        eventId: 'evt_bad_sig',
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: payment.paymentId,
        amountCents: payment.amountCents,
      });

      const eventsBefore = (
        await pool.query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM webhook_events')
      ).rows[0]!.cnt;

      // Missing signature
      const missingRes = await app.inject({
        method: 'POST',
        url: '/api/webhooks/payments',
        headers: { 'content-type': 'application/json' },
        payload: validBody,
      });
      expect(missingRes.statusCode).toBe(401);
      expect(ErrorBody.parse(missingRes.json()).code).toBe(ErrorCode.UNAUTHORIZED);

      // Tampered body
      const sigForValid = signWebhookHeader(
        WEBHOOK_SECRET,
        validBody,
        Math.floor(Date.now() / 1000),
      );
      const tamperedRes = await app.inject({
        method: 'POST',
        url: '/api/webhooks/payments',
        headers: { 'content-type': 'application/json', 'x-signature': sigForValid },
        payload: validBody.replace('evt_bad_sig', 'evt_tampered'),
      });
      expect(tamperedRes.statusCode).toBe(401);

      // Stale timestamp (> 300s skew)
      const staleRes = await sendSignedWebhook(
        app,
        {
          eventId: 'evt_stale_ts',
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: payment.paymentId,
          amountCents: payment.amountCents,
        },
        Math.floor(Date.now() / 1000) - 301,
      );
      expect(staleRes.statusCode).toBe(401);

      // Amount mismatch -> 400 VALIDATION_FAILED with zero webhook_events written
      const mismatchRes = await sendSignedWebhook(app, {
        eventId: 'evt_mismatch',
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: payment.paymentId,
        amountCents: payment.amountCents + 1,
      });
      expect(mismatchRes.statusCode).toBe(400);
      expect(ErrorBody.parse(mismatchRes.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

      const eventsAfter = (
        await pool.query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM webhook_events')
      ).rows[0]!.cnt;
      expect(eventsAfter).toBe(eventsBefore);

      const orderStatus = (
        await pool.query<{ status: string }>('SELECT status FROM orders WHERE id = $1', [
          order.orderId,
        ])
      ).rows[0]!.status;
      expect(orderStatus).toBe('reserved');
    } finally {
      await app.close();
    }
  });

  it('confirms order exactly once across parallel/duplicate redeliveries and ignores stale payment.failed', async () => {
    const clock = new ControllableClock();
    const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const offer = await createLiveNumberedOffer(app, adminCookie, clock);

      const order = ReserveOrderResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { serials: [2, 3] },
          })
        ).json(),
      );
      const payment = CheckoutResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${order.orderId}/checkout`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          })
        ).json(),
      );

      // 2 parallel deliveries with same eventId
      const eventId = `evt_${randomUUID()}`;
      const [w1, w2] = await Promise.all([
        sendSignedWebhook(app, {
          eventId,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: payment.paymentId,
          amountCents: payment.amountCents,
        }),
        sendSignedWebhook(app, {
          eventId,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: payment.paymentId,
          amountCents: payment.amountCents,
        }),
      ]);
      expect(w1.statusCode).toBe(200);
      expect(w2.statusCode).toBe(200);
      const r1 = WebhookAckResponse.parse(w1.json()).result;
      const r2 = WebhookAckResponse.parse(w2.json()).result;
      expect([r1, r2].sort()).toEqual([WebhookEventResult.APPLIED, WebhookEventResult.DUPLICATE]);

      // 3rd delivery (different eventId, same payment.succeeded) -> duplicate
      const w3 = await sendSignedWebhook(app, {
        eventId: `evt_${randomUUID()}`,
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: payment.paymentId,
        amountCents: payment.amountCents,
      });
      expect(WebhookAckResponse.parse(w3.json()).result).toBe(WebhookEventResult.DUPLICATE);

      // Late payment.failed -> ignored_stale
      const w4 = await sendSignedWebhook(app, {
        eventId: `evt_${randomUUID()}`,
        type: WebhookEventType.PAYMENT_FAILED,
        paymentId: payment.paymentId,
        amountCents: payment.amountCents,
      });
      expect(WebhookAckResponse.parse(w4.json()).result).toBe(WebhookEventResult.IGNORED_STALE);

      const orderRow = (
        await pool.query<{ status: string; receipt_id: string | null }>(
          'SELECT status, receipt_id FROM orders WHERE id = $1',
          [order.orderId],
        )
      ).rows[0]!;
      expect(orderRow.status).toBe('confirmed');
      expect(orderRow.receipt_id).toMatch(/^rcpt_/);

      const invRes = await app.inject({
        method: 'GET',
        url: `/__test/invariants/${offer.id}`,
        headers: { 'x-test-token': TEST_TOKEN },
      });
      const inv = OfferInvariantsResponse.parse(invRes.json());
      expect(inv.ok).toBe(true);
      expect(inv.counters).toEqual({ total: 5, available: 3, reserved: 0, sold: 2 });
      expect(inv.recomputed.usageHeld).toBe(0);
      expect(inv.recomputed.usagePurchased).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('handles payment.failed release + subsequent late payment.succeeded -> refund_pending, and unknown paymentId', async () => {
    const clock = new ControllableClock();
    const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const offer = await createLiveNumberedOffer(app, adminCookie, clock, 3);

      const order = ReserveOrderResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { serials: [1] },
          })
        ).json(),
      );
      const payment = CheckoutResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${order.orderId}/checkout`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          })
        ).json(),
      );

      // payment.failed releases stock and usage immediately
      const failRes = await sendSignedWebhook(app, {
        eventId: `evt_${randomUUID()}`,
        type: WebhookEventType.PAYMENT_FAILED,
        paymentId: payment.paymentId,
        amountCents: payment.amountCents,
      });
      expect(failRes.statusCode).toBe(200);
      expect(WebhookAckResponse.parse(failRes.json()).result).toBe(WebhookEventResult.APPLIED);

      const orderAfterFail = (
        await pool.query<{ status: string }>('SELECT status FROM orders WHERE id = $1', [
          order.orderId,
        ])
      ).rows[0]!;
      expect(orderAfterFail.status).toBe('payment_failed');

      const invAfterFail = OfferInvariantsResponse.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/__test/invariants/${offer.id}`,
            headers: { 'x-test-token': TEST_TOKEN },
          })
        ).json(),
      );
      expect(invAfterFail.ok).toBe(true);
      expect(invAfterFail.counters).toEqual({ total: 3, available: 3, reserved: 0, sold: 0 });

      // Subsequent late payment.succeeded on failed payment -> refund_pending + late_refund
      const lateSuccRes = await sendSignedWebhook(app, {
        eventId: `evt_${randomUUID()}`,
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: payment.paymentId,
        amountCents: payment.amountCents,
      });
      expect(lateSuccRes.statusCode).toBe(200);
      expect(WebhookAckResponse.parse(lateSuccRes.json()).result).toBe(
        WebhookEventResult.LATE_REFUND,
      );

      const payRow = (
        await pool.query<{ status: PayStatus }>('SELECT status FROM payments WHERE id = $1', [
          payment.paymentId,
        ])
      ).rows[0]!;
      expect(payRow.status).toBe(PayStatus.REFUND_PENDING);

      // Unknown paymentId -> 200 unknown_payment logged with payment_id = NULL
      const unknownEventId = `evt_unknown_${randomUUID()}`;
      const unknownRes = await sendSignedWebhook(app, {
        eventId: unknownEventId,
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: randomUUID(),
        amountCents: 1000,
      });
      expect(unknownRes.statusCode).toBe(200);
      expect(WebhookAckResponse.parse(unknownRes.json()).result).toBe(
        WebhookEventResult.UNKNOWN_PAYMENT,
      );
      const unknownRow = (
        await pool.query<{ payment_id: string | null; result: string }>(
          'SELECT payment_id, result FROM webhook_events WHERE provider_event_id = $1',
          [unknownEventId],
        )
      ).rows[0]!;
      expect(unknownRow).toEqual({ payment_id: null, result: 'unknown_payment' });
    } finally {
      await app.close();
    }
  });

  it('handles late payment after reservation expiry (D5) and transitions refund_pending -> refunded via RefundWorker', async () => {
    const clock = new ControllableClock();
    const mockRefundProvider: RefundProviderClient = {
      refundPayment: vi.fn(async ({ paymentId }) => ({
        refundRef: `ref_${paymentId.slice(0, 8)}`,
      })),
    };
    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock,
      version: '0.1.0',
      refundProvider: mockRefundProvider,
    });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const p2Cookie = await login(app, 'player2', 'player1234');

      // Single-unit drop so player B buying serial #1 proves expiry truly released it
      const offer = await createLiveNumberedOffer(app, adminCookie, clock, 1);

      // Player A reserves & checks out
      const orderA = ReserveOrderResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { serials: [1] },
          })
        ).json(),
      );
      const payA = CheckoutResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${orderA.orderId}/checkout`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          })
        ).json(),
      );

      // Advance clock past TTL and sweep via /__test/clock/advance
      const advRes = await app.inject({
        method: 'POST',
        url: '/__test/clock/advance',
        headers: { 'x-test-token': TEST_TOKEN },
        payload: { ms: 420_000 },
      });
      expect(advRes.statusCode).toBe(200);
      expect((advRes.json() as { expiredCount: number }).expiredCount).toBe(1);

      // Player B reserves and confirms serial #1
      const orderB = ReserveOrderResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { serials: [1] },
          })
        ).json(),
      );
      const payB = CheckoutResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${orderB.orderId}/checkout`,
            cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
          })
        ).json(),
      );
      const whB = await sendSignedWebhook(app, {
        eventId: `evt_b_${randomUUID()}`,
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: payB.paymentId,
        amountCents: payB.amountCents,
      });
      expect(WebhookAckResponse.parse(whB.json()).result).toBe(WebhookEventResult.APPLIED);

      // Now Player A's late webhook arrives (NOTE: webhook skew still uses real Date.now()!)
      const whA = await sendSignedWebhook(app, {
        eventId: `evt_a_${randomUUID()}`,
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: payA.paymentId,
        amountCents: payA.amountCents,
      });
      expect(whA.statusCode).toBe(200);
      expect(WebhookAckResponse.parse(whA.json()).result).toBe(WebhookEventResult.LATE_REFUND);

      // Player A's order remains expired, payment is refund_pending; Player B's order remains confirmed
      const ordersState = (
        await pool.query<{ id: string; status: string }>(
          'SELECT id, status FROM orders WHERE id = ANY($1::uuid[])',
          [[orderA.orderId, orderB.orderId]],
        )
      ).rows;
      expect(ordersState.find((o) => o.id === orderA.orderId)?.status).toBe('expired');
      expect(ordersState.find((o) => o.id === orderB.orderId)?.status).toBe('confirmed');

      const workers = getServerWorkers(app)!;
      const refundRun = await workers.refundWorker.processPendingOnce();
      expect(refundRun).toEqual({ processed: 1, refunded: 1, failed: 0 });
      expect(mockRefundProvider.refundPayment).toHaveBeenCalledTimes(1);
      expect(mockRefundProvider.refundPayment).toHaveBeenCalledWith(
        expect.objectContaining({ paymentId: payA.paymentId, amountCents: payA.amountCents }),
      );

      const payARow = (
        await pool.query<{ status: PayStatus; refund_ref: string | null }>(
          'SELECT status, refund_ref FROM payments WHERE id = $1',
          [payA.paymentId],
        )
      ).rows[0]!;
      expect(payARow.status).toBe(PayStatus.REFUNDED);
      expect(payARow.refund_ref).toBe(`ref_${payA.paymentId.slice(0, 8)}`);

      const invRes = await app.inject({
        method: 'GET',
        url: `/__test/invariants/${offer.id}`,
        headers: { 'x-test-token': TEST_TOKEN },
      });
      expect(OfferInvariantsResponse.parse(invRes.json()).ok).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('releases reserved units immediately when late payment.succeeded arrives after expires_at before sweeper runs', async () => {
    const clock = new ControllableClock();
    const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const offer = await createLiveNumberedOffer(app, adminCookie, clock, 2);

      const order = ReserveOrderResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { serials: [1] },
          })
        ).json(),
      );
      const payment = CheckoutResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${order.orderId}/checkout`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          })
        ).json(),
      );

      // Advance clock past TTL WITHOUT running sweeper
      clock.advance(420_000);

      const whRes = await sendSignedWebhook(app, {
        eventId: `evt_before_sweeper_${randomUUID()}`,
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: payment.paymentId,
        amountCents: payment.amountCents,
      });
      expect(whRes.statusCode).toBe(200);
      expect(WebhookAckResponse.parse(whRes.json()).result).toBe(WebhookEventResult.LATE_REFUND);

      const orderRow = (
        await pool.query<{ status: string }>('SELECT status FROM orders WHERE id = $1', [
          order.orderId,
        ])
      ).rows[0]!;
      expect(orderRow.status).toBe('expired');

      const invRes = await app.inject({
        method: 'GET',
        url: `/__test/invariants/${offer.id}`,
        headers: { 'x-test-token': TEST_TOKEN },
      });
      const inv = OfferInvariantsResponse.parse(invRes.json());
      expect(inv.ok).toBe(true);
      expect(inv.counters).toEqual({ total: 2, available: 2, reserved: 0, sold: 0 });
      expect(inv.recomputed.usageHeld).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('enforces exact expires_at boundary in webhooks, handles payment.failed on already-expired orders, and triggers RefundWorker automatically', async () => {
    let fixedNowMs = new Date('2027-04-01T12:00:00.000Z').getTime();
    const fixedClock: Clock = {
      now: () => new Date(fixedNowMs),
      offsetMs: () => 0,
    };
    let resolveRefundNotice!: () => void;
    const refundCalled = new Promise<void>((res) => {
      resolveRefundNotice = res;
    });
    const mockRefundProvider: RefundProviderClient = {
      refundPayment: vi.fn(async ({ paymentId }) => {
        resolveRefundNotice();
        return { refundRef: `ref_auto_${paymentId.slice(0, 8)}` };
      }),
    };

    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock: fixedClock,
      version: '0.1.0',
      refundProvider: mockRefundProvider,
    });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const offer = await createLiveNumberedOffer(app, adminCookie, new ControllableClock(), 4);
      // Adjust offer opens_at/ends_at around fixedClock
      await pool.query('UPDATE offers SET opens_at = $2, ends_at = $3 WHERE id = $1', [
        offer.id,
        new Date(fixedNowMs - 60_000),
        new Date(fixedNowMs + 3_600_000),
      ]);

      const ordConfirm = ReserveOrderResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { serials: [1] },
          })
        ).json(),
      );
      const payConfirm = CheckoutResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${ordConfirm.orderId}/checkout`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          })
        ).json(),
      );

      const ordLate = ReserveOrderResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { serials: [2] },
          })
        ).json(),
      );
      const payLate = CheckoutResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${ordLate.orderId}/checkout`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          })
        ).json(),
      );

      const ordFailAfterExp = ReserveOrderResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { serials: [3] },
          })
        ).json(),
      );
      const payFailAfterExp = CheckoutResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${ordFailAfterExp.orderId}/checkout`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          })
        ).json(),
      );

      // 1ms before expires_at -> payment.succeeded confirms order
      fixedNowMs = Date.parse(ordConfirm.expiresAt) - 1;
      const whBeforeExp = await sendSignedWebhook(app, {
        eventId: `evt_1ms_${randomUUID()}`,
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: payConfirm.paymentId,
        amountCents: payConfirm.amountCents,
      });
      expect(WebhookAckResponse.parse(whBeforeExp.json()).result).toBe(WebhookEventResult.APPLIED);

      // At exact expires_at: first expire ordFailAfterExp via sweeper, leaving ordLate reserved at exact expires_at
      fixedNowMs = Date.parse(ordLate.expiresAt);
      const sweeper = new ReservationSweeper({
        pool,
        clock: fixedClock,
        logger: { info: vi.fn(), error: vi.fn() },
      });
      // Lock ordLate briefly with another client so sweeper.tick() skips it via SKIP LOCKED and expires only ordFailAfterExp
      const blocker = await pool.connect();
      try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT id FROM orders WHERE id = $1 FOR UPDATE', [ordLate.orderId]);
        const tickRes = await sweeper.tick();
        expect(tickRes?.expiredCount).toBe(1);
      } finally {
        await blocker.query('ROLLBACK').catch(() => {});
        blocker.release();
      }

      // payment.failed arriving after order already expired -> applied, payment=failed, order stays expired, no double-release
      const whFailAfterExp = await sendSignedWebhook(app, {
        eventId: `evt_fail_exp_${randomUUID()}`,
        type: WebhookEventType.PAYMENT_FAILED,
        paymentId: payFailAfterExp.paymentId,
        amountCents: payFailAfterExp.amountCents,
      });
      expect(WebhookAckResponse.parse(whFailAfterExp.json()).result).toBe(
        WebhookEventResult.APPLIED,
      );
      expect(
        (
          await pool.query<{ status: string }>('SELECT status FROM orders WHERE id = $1', [
            ordFailAfterExp.orderId,
          ])
        ).rows[0]!.status,
      ).toBe('expired');
      expect(
        (
          await pool.query<{ status: PayStatus }>('SELECT status FROM payments WHERE id = $1', [
            payFailAfterExp.paymentId,
          ])
        ).rows[0]!.status,
      ).toBe(PayStatus.FAILED);

      // Start RefundWorker so triggerSoon() runs automatically when late_refund arrives at exact expires_at
      const workers = getServerWorkers(app)!;
      workers.refundWorker.start();

      const whAtExp = await sendSignedWebhook(app, {
        eventId: `evt_at_exp_${randomUUID()}`,
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: payLate.paymentId,
        amountCents: payLate.amountCents,
      });
      expect(WebhookAckResponse.parse(whAtExp.json()).result).toBe(WebhookEventResult.LATE_REFUND);

      await refundCalled;
      // Wait briefly for the post-HTTP UPDATE payments SET status='refunded' to commit
      const deadline = Date.now() + 2000;
      let lateStatus: PayStatus | undefined;
      while (Date.now() < deadline) {
        const row = (
          await pool.query<{ status: PayStatus }>('SELECT status FROM payments WHERE id = $1', [
            payLate.paymentId,
          ])
        ).rows[0]!;
        lateStatus = row.status;
        if (lateStatus === PayStatus.REFUNDED) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(lateStatus).toBe(PayStatus.REFUNDED);

      const inv = (await computeOfferInvariants(pool, offer.id))!;
      expect(inv.ok).toBe(true);
      expect(inv.counters).toEqual({ total: 4, available: 3, reserved: 0, sold: 1 });
    } finally {
      await app.close();
    }
  });

  it('verifies ReservationSweeper DB batch draining (> batchSize) and exact expires_at boundary on numbered units', async () => {
    let fixedNowMs = new Date('2027-05-01T12:00:00.000Z').getTime();
    const fixedClock: Clock = {
      now: () => new Date(fixedNowMs),
      offsetMs: () => 0,
    };
    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock: fixedClock,
      version: '0.1.0',
    });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const offer = await createLiveNumberedOffer(app, adminCookie, new ControllableClock(), 5);
      await pool.query('UPDATE offers SET opens_at = $2, ends_at = $3 WHERE id = $1', [
        offer.id,
        new Date(fixedNowMs - 60_000),
        new Date(fixedNowMs + 3_600_000),
      ]);

      // Reserve all 5 serials in 5 separate orders
      let expiresAtMs = 0;
      for (let serial = 1; serial <= 5; serial++) {
        const ord = ReserveOrderResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/offers/${offer.id}/reserve`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
              headers: { 'idempotency-key': randomUUID() },
              payload: { serials: [serial] },
            })
          ).json(),
        );
        expiresAtMs = Date.parse(ord.expiresAt);
      }

      const sweeper = new ReservationSweeper({
        pool,
        clock: fixedClock,
        logger: { info: vi.fn(), error: vi.fn() },
        batchSize: 2,
      });

      // 1ms before expires_at -> 0 expired
      fixedNowMs = expiresAtMs - 1;
      expect((await sweeper.sweepNow()).expiredCount).toBe(0);

      // At exact expires_at -> sweepNow with batchSize=2 drains all 5 across 3 batches
      fixedNowMs = expiresAtMs;
      const sweepRes = await sweeper.sweepNow();
      expect(sweepRes).toEqual({ scannedCount: 5, expiredCount: 5 });

      const unitsRows = (
        await pool.query<{ serial: number; status: string; order_id: string | null }>(
          'SELECT serial, status, order_id FROM units WHERE offer_id = $1 ORDER BY serial ASC',
          [offer.id],
        )
      ).rows;
      expect(unitsRows.every((u) => u.status === 'available' && u.order_id === null)).toBe(true);

      const inv = (await computeOfferInvariants(pool, offer.id))!;
      expect(inv.ok).toBe(true);
      expect(inv.counters).toEqual({ total: 5, available: 5, reserved: 0, sold: 0 });
      expect(inv.recomputed.usageHeld).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('samples webhook Clock after acquiring payments FOR UPDATE lock (f56b5c9)', async () => {
    let fixedNowMs = new Date('2027-06-01T12:00:00.000Z').getTime();
    const fixedClock: Clock = {
      now: () => new Date(fixedNowMs),
      offsetMs: () => 0,
    };
    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock: fixedClock,
      version: '0.1.0',
    });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const offer = await createLiveNumberedOffer(app, adminCookie, fixedClock, 2);

      const order = ReserveOrderResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { serials: [1] },
          })
        ).json(),
      );
      const payment = CheckoutResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${order.orderId}/checkout`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          })
        ).json(),
      );

      // Hold the payments row lock on a separate connection so the webhook blocks at FOR UPDATE.
      const lockClient = await pool.connect();
      let lockReleased = false;
      let whPromise: Promise<Awaited<ReturnType<typeof sendSignedWebhook>>> | null = null;
      const preLockMs = fixedNowMs + 1_000;
      const postLockMs = fixedNowMs + 6_000;
      fixedNowMs = preLockMs;

      try {
        await lockClient.query('BEGIN');
        await lockClient.query('SELECT id FROM payments WHERE id = $1 FOR UPDATE', [
          payment.paymentId,
        ]);

        whPromise = sendSignedWebhook(app, {
          eventId: `evt_post_lock_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: payment.paymentId,
          amountCents: payment.amountCents,
        });

        // Wait deterministically until Postgres reports the webhook backend blocked on the row lock.
        const deadline = Date.now() + 2_000;
        let blockedOnLock = false;
        while (Date.now() < deadline) {
          const waitRes = await pool.query<{ cnt: number }>(
            `SELECT COUNT(*)::int AS cnt
             FROM pg_stat_activity
             WHERE datname = current_database()
               AND pid <> pg_backend_pid()
               AND wait_event_type = 'Lock'
               AND query LIKE '%FROM payments%'`,
          );
          if ((waitRes.rows[0]?.cnt ?? 0) >= 1) {
            blockedOnLock = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 5));
        }
        expect(blockedOnLock).toBe(true);

        // Advance the clock while the webhook is queued on FOR UPDATE, then release the lock.
        fixedNowMs = postLockMs;
        await lockClient.query('COMMIT');
        lockReleased = true;
      } finally {
        if (!lockReleased) {
          await lockClient.query('ROLLBACK').catch(() => {});
        }
        lockClient.release();
        if (!lockReleased && whPromise) {
          await whPromise.catch(() => {});
        }
      }

      const whRes = await whPromise!;
      expect(whRes.statusCode).toBe(200);
      expect(WebhookAckResponse.parse(whRes.json()).result).toBe(WebhookEventResult.APPLIED);

      const evRow = (
        await pool.query<{ received_at: Date }>(
          'SELECT received_at FROM webhook_events WHERE payment_id = $1',
          [payment.paymentId],
        )
      ).rows[0]!;
      const payRow = (
        await pool.query<{ updated_at: Date }>('SELECT updated_at FROM payments WHERE id = $1', [
          payment.paymentId,
        ])
      ).rows[0]!;
      const ordRow = (
        await pool.query<{ confirmed_at: Date }>('SELECT confirmed_at FROM orders WHERE id = $1', [
          order.orderId,
        ])
      ).rows[0]!;

      expect(evRow.received_at.getTime()).toBe(postLockMs);
      expect(payRow.updated_at.getTime()).toBe(postLockMs);
      expect(ordRow.confirmed_at.getTime()).toBe(postLockMs);
    } finally {
      await app.close();
    }
  });

  it('returns admin webhookEvents ordered by serialized id ASC even when received_at is non-monotonic (f56b5c9)', async () => {
    const baseMs = new Date('2027-06-02T12:00:00.000Z').getTime();
    let fixedNowMs = baseMs;
    const fixedClock: Clock = {
      now: () => new Date(fixedNowMs),
      offsetMs: () => 0,
    };
    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock: fixedClock,
      version: '0.1.0',
    });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const offer = await createLiveNumberedOffer(app, adminCookie, fixedClock, 2);

      const order = ReserveOrderResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { serials: [1] },
          })
        ).json(),
      );
      const payment = CheckoutResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${order.orderId}/checkout`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          })
        ).json(),
      );

      const evtFirst = `evt_first_${randomUUID()}`;
      const evtDup = `evt_dup_${randomUUID()}`;
      const evtStale = `evt_stale_${randomUUID()}`;

      // Deliver events with strictly decreasing received_at timestamps (e.g., clock reset / skew).
      fixedNowMs = baseMs + 10_000;
      const r1 = await sendSignedWebhook(app, {
        eventId: evtFirst,
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: payment.paymentId,
        amountCents: payment.amountCents,
      });
      expect(WebhookAckResponse.parse(r1.json()).result).toBe(WebhookEventResult.APPLIED);

      fixedNowMs = baseMs + 1_000;
      const r2 = await sendSignedWebhook(app, {
        eventId: evtDup,
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: payment.paymentId,
        amountCents: payment.amountCents,
      });
      expect(WebhookAckResponse.parse(r2.json()).result).toBe(WebhookEventResult.DUPLICATE);

      fixedNowMs = baseMs + 500;
      const r3 = await sendSignedWebhook(app, {
        eventId: evtStale,
        type: WebhookEventType.PAYMENT_FAILED,
        paymentId: payment.paymentId,
        amountCents: payment.amountCents,
      });
      expect(WebhookAckResponse.parse(r3.json()).result).toBe(WebhookEventResult.IGNORED_STALE);

      const adminOrdersRes = await app.inject({
        method: 'GET',
        url: `/api/admin/orders?offerId=${offer.id}`,
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
      });
      expect(adminOrdersRes.statusCode).toBe(200);
      const adminOrders = AdminOrdersResponse.parse(adminOrdersRes.json());
      expect(adminOrders.items).toHaveLength(1);

      const events = adminOrders.items[0]!.webhookEvents;
      expect(events.map((e) => e.result)).toEqual([
        WebhookEventResult.APPLIED,
        WebhookEventResult.DUPLICATE,
        WebhookEventResult.IGNORED_STALE,
      ]);
      expect(events.map((e) => e.providerEventId)).toEqual([evtFirst, evtDup, evtStale]);
      expect(Date.parse(events[0]!.receivedAt)).toBeGreaterThan(Date.parse(events[1]!.receivedAt));
      expect(Date.parse(events[1]!.receivedAt)).toBeGreaterThan(Date.parse(events[2]!.receivedAt));
    } finally {
      await app.close();
    }
  });

  it('rejects a validly signed but schema-invalid webhook with 400 VALIDATION_FAILED and zero DB writes', async () => {
    const clock = new ControllableClock();
    const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

    try {
      const eventsBefore = (
        await pool.query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM webhook_events')
      ).rows[0]!.cnt;

      const rawInvalid = JSON.stringify({
        eventId: 'evt_schema_invalid',
        type: 'payment.unknown_type',
        paymentId: 'not-a-uuid',
        amountCents: -100,
      });
      const sig = signWebhookHeader(WEBHOOK_SECRET, rawInvalid, Math.floor(Date.now() / 1000));

      const res = await app.inject({
        method: 'POST',
        url: '/api/webhooks/payments',
        headers: {
          'content-type': 'application/json',
          'x-signature': sig,
        },
        payload: rawInvalid,
      });
      expect(res.statusCode).toBe(400);
      expect(ErrorBody.parse(res.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

      const eventsAfter = (
        await pool.query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM webhook_events')
      ).rows[0]!.cnt;
      expect(eventsAfter).toBe(eventsBefore);
    } finally {
      await app.close();
    }
  });

  it('gates raw gift claimUrl in gift.link_issued logs to non-production environments', async () => {
    const clock = new ControllableClock();

    const runGiftConfirm = async (appEnv: 'local' | 'production') => {
      const logChunks: string[] = [];
      const loggerStream = new Writable({
        write(chunk, _enc, cb) {
          logChunks.push(String(chunk));
          cb();
        },
      });

      const app = buildServer({
        config: makeConfig(dbUrl, {
          APP_ENV: appEnv,
          LOG_LEVEL: 'info',
          TEST_CONTROLS: appEnv !== 'production',
          TEST_CONTROL_TOKEN: appEnv !== 'production' ? TEST_TOKEN : undefined,
        }),
        pool,
        clock,
        version: '0.1.0',
        loggerStream,
      });

      try {
        const adminCookie = await login(app, 'admin', 'admin1234');
        const p1Cookie = await login(app, 'player1', 'player1234');
        const offer = await createLiveNumberedOffer(app, adminCookie, clock, 2);

        const reserveRes = await app.inject({
          method: 'POST',
          url: `/api/offers/${offer.id}/reserve`,
          cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          headers: { 'idempotency-key': randomUUID() },
          payload: { serials: [1], recipientUsername: 'player2' },
        });
        expect(reserveRes.statusCode).toBe(201);
        const order = ReserveOrderResponse.parse(reserveRes.json());

        const checkoutRes = await app.inject({
          method: 'POST',
          url: `/api/orders/${order.orderId}/checkout`,
          cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        });
        expect(checkoutRes.statusCode).toBe(201);
        const payment = CheckoutResponse.parse(checkoutRes.json());

        const whRes = await sendSignedWebhook(app, {
          eventId: `evt_gift_env_${appEnv}_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: payment.paymentId,
          amountCents: payment.amountCents,
        });
        expect(whRes.statusCode).toBe(200);
        expect(WebhookAckResponse.parse(whRes.json()).result).toBe(WebhookEventResult.APPLIED);

        const claimRows = await pool.query<{ order_id: string }>(
          'SELECT order_id FROM gift_claims WHERE order_id = $1',
          [order.orderId],
        );
        expect(claimRows.rows).toHaveLength(1);

        const parsedLogs = logChunks
          .join('')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        const giftLog = parsedLogs.find(
          (entry) => entry.event === 'gift.link_issued' && entry.orderId === order.orderId,
        );
        expect(giftLog).toBeDefined();
        expect(giftLog?.recipient).toBe('player2');
        return { giftLog: giftLog!, rawOutput: logChunks.join('') };
      } finally {
        await app.close();
      }
    };

    const localRes = await runGiftConfirm('local');
    expect(typeof localRes.giftLog.claimUrl).toBe('string');
    expect(String(localRes.giftLog.claimUrl)).toMatch(/^http:\/\/localhost:5173\/gift\/[^/]+$/);

    const prodRes = await runGiftConfirm('production');
    expect(prodRes.giftLog.claimUrl).toBeUndefined();
    expect(prodRes.rawOutput).not.toContain('/gift/');
  });
});
