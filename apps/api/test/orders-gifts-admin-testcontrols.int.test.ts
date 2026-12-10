import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Writable } from 'node:stream';
import {
  AdminOrdersResponse,
  CheckoutResponse,
  ClaimGiftResponse,
  ErrorBody,
  ErrorCode,
  GiftClaimStatus,
  MyOrdersResponse,
  OfferDetailResponse,
  OfferInvariantsResponse,
  OfferStockResponse,
  OfferSummaryDto,
  OrderDetailResponse,
  OrderViewerRole,
  ReceiptDto,
  ReserveOrderResponse,
  TestClockAdvanceResponse,
  TestClockResponse,
  TestCreatePlayersResponse,
  WebhookAckResponse,
  WebhookEventType,
} from '@dropvault/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE_NAME } from '../src/auth/sessions.js';
import { ControllableClock } from '../src/clock.js';
import type { AppConfig } from '../src/config.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPool } from '../src/db/pool.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer } from '../src/http/server.js';
import { signWebhookHeader } from '../src/payments/signing.js';

const databaseUrl = process.env.DATABASE_URL;
const requireDb = process.env.CI === 'true' || process.env.REQUIRE_DB === 'true';

if (!databaseUrl && requireDb) {
  throw new Error(
    'orders-gifts-admin-testcontrols.int.test.ts requires DATABASE_URL when CI=true or REQUIRE_DB=true',
  );
}

const WEBHOOK_SECRET = 'a'.repeat(32);
const TEST_TOKEN = 'c'.repeat(32);

function makeConfig(dbUrl: string, overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    APP_ENV: 'local',
    PORT: 3000,
    DATABASE_URL: dbUrl,
    DB_POOL_MAX: 20,
    LOG_LEVEL: 'info',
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

describe.skipIf(!databaseUrl)(
  'Orders, gifts, admin orders/reconcile & test controls integration',
  () => {
    const suffix = randomUUID().replace(/-/g, '');
    const dbName = `dropvault_gifts_${suffix}`;
    const migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations');
    let adminPool: pg.Pool;
    let pool: pg.Pool;
    let dbUrl: string;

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

    function sendSignedWebhook(
      app: ReturnType<typeof buildServer>,
      body: {
        eventId: string;
        type: WebhookEventType;
        paymentId: string;
        amountCents: number;
      },
    ) {
      const raw = JSON.stringify(body);
      const sig = signWebhookHeader(WEBHOOK_SECRET, raw, Math.floor(Date.now() / 1000));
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

    it('enforces gift visibility, recipient limit, gift.link_issued log, wrong-user claim safety, expired link, late-refunded gift, and admin orders/reconcile', async () => {
      const clock = new ControllableClock();
      const logChunks: string[] = [];
      const loggerStream = new Writable({
        write(chunk, _enc, cb) {
          logChunks.push(String(chunk));
          cb();
        },
      });

      const app = buildServer({
        config: makeConfig(dbUrl),
        pool,
        clock,
        version: '0.1.0',
        loggerStream,
      });

      try {
        const adminCookie = await login(app, 'admin', 'admin1234');
        const p1Cookie = await login(app, 'player1', 'player1234');
        const p2Cookie = await login(app, 'player2', 'player1234');
        const p3Cookie = await login(app, 'player3', 'player1234');

        const gameId = (await pool.query<{ id: string }>('SELECT id FROM games LIMIT 1')).rows[0]!
          .id;
        const nowMs = clock.now().getTime();
        const offer = OfferSummaryDto.parse(
          (
            await app.inject({
              method: 'POST',
              url: '/api/admin/offers',
              cookies: { [SESSION_COOKIE_NAME]: adminCookie },
              payload: {
                gameId,
                title: 'Gift Integration Drop',
                description: 'Gift flow verification',
                category: 'bundle',
                priceCents: 3999,
                stockType: 'numbered',
                totalStock: 10,
                perPlayerLimit: 2,
                opensAt: new Date(nowMs - 60_000).toISOString(),
                endsAt: new Date(nowMs + 100 * 3_600_000).toISOString(),
              },
            })
          ).json(),
        );

        // 1. player1 reserves a gift for player2 (counts toward player2's limit, NOT player1's)
        const gift1 = ReserveOrderResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/offers/${offer.id}/reserve`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
              headers: { 'idempotency-key': randomUUID() },
              payload: { serials: [1], recipientUsername: 'player2' },
            })
          ).json(),
        );
        expect(gift1.isGift).toBe(true);
        expect(gift1.buyerId).not.toBe(gift1.recipientId);

        // Verify limit charged to player2 (held=1, remaining=1), NOT player1 (held=0, remaining=2)
        const p1Detail = OfferDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/offers/${offer.id}`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).json(),
        );
        expect(p1Detail.myUsage).toEqual({ held: 0, purchased: 0, remainingLimit: 2 });

        const p2Detail = OfferDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/offers/${offer.id}`,
              cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
            })
          ).json(),
        );
        expect(p2Detail.myUsage).toEqual({ held: 1, purchased: 0, remainingLimit: 1 });

        // Before confirmation: player1 sees the gift order; player2 does NOT (404 on :id)
        const p1OrdersBefore = MyOrdersResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: '/api/orders',
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).json(),
        );
        const buyerViewBefore = p1OrdersBefore.items.find((o) => o.id === gift1.orderId);
        expect(buyerViewBefore?.viewerRole).toBe(OrderViewerRole.BUYER);
        expect(buyerViewBefore?.receiptId).toBeNull();
        expect(buyerViewBefore?.giftClaimStatus).toBeNull();

        const p2OrdersBefore = MyOrdersResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: '/api/orders',
              cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
            })
          ).json(),
        );
        expect(p2OrdersBefore.items.some((o) => o.id === gift1.orderId)).toBe(false);

        const p2OrderDetailBefore = await app.inject({
          method: 'GET',
          url: `/api/orders/${gift1.orderId}`,
          cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
        });
        expect(p2OrderDetailBefore.statusCode).toBe(404);

        // Checkout & confirm gift1
        const pay1 = CheckoutResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/orders/${gift1.orderId}/checkout`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).json(),
        );
        const wh1 = await sendSignedWebhook(app, {
          eventId: `evt_g1_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: pay1.paymentId,
          amountCents: pay1.amountCents,
        });
        expect(WebhookAckResponse.parse(wh1.json()).result).toBe('applied');

        // Extract claimUrl from structured pino log line
        const logLines = logChunks
          .join('')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        const giftLog = logLines.find(
          (entry) => entry.event === 'gift.link_issued' && entry.orderId === gift1.orderId,
        );
        expect(giftLog).toBeDefined();
        expect(giftLog!.recipient).toBe('player2');
        const claimUrl = String(giftLog!.claimUrl);
        const token1 = claimUrl.split('/gift/')[1]!;
        expect(token1.length).toBeGreaterThan(20);

        // After confirmation: buyer sees sent & receiptId=null; recipient sees receiptId & sent
        const p1OrderAfter = OrderDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${gift1.orderId}`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).json(),
        ).order;
        expect(p1OrderAfter.viewerRole).toBe(OrderViewerRole.BUYER);
        expect(p1OrderAfter.giftClaimStatus).toBe(GiftClaimStatus.SENT);
        expect(p1OrderAfter.receiptId).toBeNull();
        expect(p1OrderAfter.counterparty?.username).toBe('player2');

        const p2OrderAfter = OrderDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${gift1.orderId}`,
              cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
            })
          ).json(),
        ).order;
        expect(p2OrderAfter.viewerRole).toBe(OrderViewerRole.RECIPIENT);
        expect(p2OrderAfter.giftClaimStatus).toBe(GiftClaimStatus.SENT);
        expect(p2OrderAfter.receiptId).toMatch(/^rcpt_/);
        expect(p2OrderAfter.counterparty?.username).toBe('player1');

        const receiptId1 = p2OrderAfter.receiptId!;

        // Receipt auth boundary: player2 -> 200, admin -> 200, player1 (buyer) -> 404, player3 -> 404
        expect(
          (
            await app.inject({
              method: 'GET',
              url: `/api/receipts/${receiptId1}`,
              cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
            })
          ).statusCode,
        ).toBe(200);
        expect(
          (
            await app.inject({
              method: 'GET',
              url: `/api/receipts/${receiptId1}`,
              cookies: { [SESSION_COOKIE_NAME]: adminCookie },
            })
          ).statusCode,
        ).toBe(200);
        expect(
          (
            await app.inject({
              method: 'GET',
              url: `/api/receipts/${receiptId1}`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).statusCode,
        ).toBe(404);
        expect(
          (
            await app.inject({
              method: 'GET',
              url: `/api/receipts/${receiptId1}`,
              cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
            })
          ).statusCode,
        ).toBe(404);

        // Wrong-user claim does NOT consume token (F2)
        const wrongClaim = await app.inject({
          method: 'POST',
          url: '/api/gifts/claim',
          cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
          payload: { token: token1 },
        });
        expect(wrongClaim.statusCode).toBe(404);
        expect(ErrorBody.parse(wrongClaim.json()).code).toBe(ErrorCode.GIFT_LINK_INVALID);

        // Recipient claims -> 200 with ReceiptDto
        const okClaim = await app.inject({
          method: 'POST',
          url: '/api/gifts/claim',
          cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
          payload: { token: token1 },
        });
        expect(okClaim.statusCode).toBe(200);
        const claimedBody = ClaimGiftResponse.parse(okClaim.json());
        expect(claimedBody.orderId).toBe(gift1.orderId);
        expect(claimedBody.receiptId).toBe(receiptId1);
        expect(claimedBody.receipt.isGift).toBe(true);
        expect(claimedBody.receipt.giftedBy?.username).toBe('player1');

        // Recipient repeat claim -> 409 ALREADY_CLAIMED; wrong user still gets 404 GIFT_LINK_INVALID
        const repeatClaim = await app.inject({
          method: 'POST',
          url: '/api/gifts/claim',
          cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
          payload: { token: token1 },
        });
        expect(repeatClaim.statusCode).toBe(409);
        expect(ErrorBody.parse(repeatClaim.json()).code).toBe(ErrorCode.ALREADY_CLAIMED);

        const wrongAfterClaim = await app.inject({
          method: 'POST',
          url: '/api/gifts/claim',
          cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
          payload: { token: token1 },
        });
        expect(wrongAfterClaim.statusCode).toBe(404);
        expect(ErrorBody.parse(wrongAfterClaim.json()).code).toBe(ErrorCode.GIFT_LINK_INVALID);

        // Buyer now sees giftClaimStatus: 'opened'
        const p1OrderOpened = OrderDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${gift1.orderId}`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).json(),
        ).order;
        expect(p1OrderOpened.giftClaimStatus).toBe(GiftClaimStatus.OPENED);

        // 2. Late-refunded gift (F1): player1 reserves gift for player2 (serial 2), expires, late payment arrives
        const giftLate = ReserveOrderResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/offers/${offer.id}/reserve`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
              headers: { 'idempotency-key': randomUUID() },
              payload: { serials: [2], recipientUsername: 'player2' },
            })
          ).json(),
        );
        const payLate = CheckoutResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/orders/${giftLate.orderId}/checkout`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).json(),
        );

        // Advance clock past 420s via /__test/clock/advance -> expires giftLate
        const advExpire = TestClockAdvanceResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: '/__test/clock/advance',
              headers: { 'x-test-token': TEST_TOKEN },
              payload: { ms: 420_000 },
            })
          ).json(),
        );
        expect(advExpire.expiredCount).toBe(1);

        // Late webhook arrives for giftLate
        const whLate = await sendSignedWebhook(app, {
          eventId: `evt_late_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: payLate.paymentId,
          amountCents: payLate.amountCents,
        });
        expect(WebhookAckResponse.parse(whLate.json()).result).toBe('late_refund');

        // Buyer sees refundedLate: true; recipient still sees 404 and usage remains 1 (from gift1 only)
        const buyerLateView = OrderDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${giftLate.orderId}`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).json(),
        ).order;
        expect(buyerLateView.refundedLate).toBe(true);

        const recipLateView = await app.inject({
          method: 'GET',
          url: `/api/orders/${giftLate.orderId}`,
          cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
        });
        expect(recipLateView.statusCode).toBe(404);

        const p2DetailAfterLate = OfferDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/offers/${offer.id}`,
              cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
            })
          ).json(),
        );
        expect(p2DetailAfterLate.myUsage).toEqual({ held: 0, purchased: 1, remainingLimit: 1 });

        // 3. Expired unclaimed gift link (#7) - note session TTL is 24h while gift claim TTL is 72h,
        // so we test clock advance + re-login or check directly after re-logging in.
        const gift2 = ReserveOrderResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/offers/${offer.id}/reserve`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
              headers: { 'idempotency-key': randomUUID() },
              payload: { serials: [3], recipientUsername: 'player2' },
            })
          ).json(),
        );
        const pay2 = CheckoutResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/orders/${gift2.orderId}/checkout`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).json(),
        );
        await sendSignedWebhook(app, {
          eventId: `evt_g2_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: pay2.paymentId,
          amountCents: pay2.amountCents,
        });

        const logLines2 = logChunks
          .join('')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        const gift2Log = logLines2.find(
          (entry) => entry.event === 'gift.link_issued' && entry.orderId === gift2.orderId,
        )!;
        const token2 = String(gift2Log.claimUrl).split('/gift/')[1]!;

        // Advance clock past GIFT_CLAIM_TTL_HOURS (72h)
        await app.inject({
          method: 'POST',
          url: '/__test/clock/advance',
          headers: { 'x-test-token': TEST_TOKEN },
          payload: { ms: 72 * 3_600_000 },
        });

        // Re-login after 72h session expiry
        const p1CookieFresh = await login(app, 'player1', 'player1234');
        const p2CookieFresh = await login(app, 'player2', 'player1234');
        const adminCookieFresh = await login(app, 'admin', 'admin1234');

        const expiredClaim = await app.inject({
          method: 'POST',
          url: '/api/gifts/claim',
          cookies: { [SESSION_COOKIE_NAME]: p2CookieFresh },
          payload: { token: token2 },
        });
        expect(expiredClaim.statusCode).toBe(404);
        expect(ErrorBody.parse(expiredClaim.json()).code).toBe(ErrorCode.GIFT_LINK_INVALID);

        const p1Gift2Order = OrderDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${gift2.orderId}`,
              cookies: { [SESSION_COOKIE_NAME]: p1CookieFresh },
            })
          ).json(),
        ).order;
        expect(p1Gift2Order.giftClaimStatus).toBe(GiftClaimStatus.LINK_EXPIRED);

        // Ownership and recipient usage unchanged (purchased=2, receipt still accessible to player2)
        const p2Gift2Order = OrderDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${gift2.orderId}`,
              cookies: { [SESSION_COOKIE_NAME]: p2CookieFresh },
            })
          ).json(),
        ).order;
        expect(p2Gift2Order.receiptId).toMatch(/^rcpt_/);
        expect(
          ReceiptDto.parse(
            (
              await app.inject({
                method: 'GET',
                url: `/api/receipts/${p2Gift2Order.receiptId}`,
                cookies: { [SESSION_COOKIE_NAME]: p2CookieFresh },
              })
            ).json(),
          ).orderId,
        ).toBe(gift2.orderId);

        // 4. Admin stock reconcile & admin orders with filters & webhook history
        const stockRes = OfferStockResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/admin/offers/${offer.id}/stock`,
              cookies: { [SESSION_COOKIE_NAME]: adminCookieFresh },
            })
          ).json(),
        );
        expect(stockRes.reconcile).toEqual({ ok: true, diffs: [] });

        // Non-admin gets 403 on GET /api/admin/orders
        const playerAdminOrders = await app.inject({
          method: 'GET',
          url: '/api/admin/orders',
          cookies: { [SESSION_COOKIE_NAME]: p1CookieFresh },
        });
        expect(playerAdminOrders.statusCode).toBe(403);

        const adminOrdersRes = AdminOrdersResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/admin/orders?offerId=${offer.id}`,
              cookies: { [SESSION_COOKIE_NAME]: adminCookieFresh },
            })
          ).json(),
        );
        expect(adminOrdersRes.total).toBe(3);
        const lateAdminOrder = adminOrdersRes.items.find((o) => o.id === giftLate.orderId)!;
        expect(lateAdminOrder.refundedLate).toBe(true);
        expect(lateAdminOrder.payment?.status).toBe('refund_pending');
        expect(lateAdminOrder.webhookEvents).toHaveLength(1);
        expect(lateAdminOrder.webhookEvents[0]?.result).toBe('late_refund');

        // Filter by status & paymentStatus
        const filteredOrders = AdminOrdersResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/admin/orders?offerId=${offer.id}&status=expired&paymentStatus=refund_pending`,
              cookies: { [SESSION_COOKIE_NAME]: adminCookieFresh },
            })
          ).json(),
        );
        expect(filteredOrders.total).toBe(1);
        expect(filteredOrders.items[0]?.id).toBe(giftLate.orderId);

        // Self-purchase viewerRole: 'self', receipt access, and unrelated-player 404 on GET /api/orders/:id
        const p3CookieFresh = await login(app, 'player3', 'player1234');
        const selfOrder = ReserveOrderResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/offers/${offer.id}/reserve`,
              cookies: { [SESSION_COOKIE_NAME]: p3CookieFresh },
              headers: { 'idempotency-key': randomUUID() },
              payload: { serials: [4] },
            })
          ).json(),
        );
        expect(selfOrder.isGift).toBe(false);
        const p3SelfBefore = OrderDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${selfOrder.orderId}`,
              cookies: { [SESSION_COOKIE_NAME]: p3CookieFresh },
            })
          ).json(),
        ).order;
        expect(p3SelfBefore.viewerRole).toBe(OrderViewerRole.SELF);
        expect(p3SelfBefore.counterparty).toBeNull();
        expect(p3SelfBefore.receiptId).toBeNull();
        expect(p3SelfBefore.giftClaimStatus).toBeNull();

        const p1OnP3Order = await app.inject({
          method: 'GET',
          url: `/api/orders/${selfOrder.orderId}`,
          cookies: { [SESSION_COOKIE_NAME]: p1CookieFresh },
        });
        expect(p1OnP3Order.statusCode).toBe(404);

        const selfPay = CheckoutResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/orders/${selfOrder.orderId}/checkout`,
              cookies: { [SESSION_COOKIE_NAME]: p3CookieFresh },
            })
          ).json(),
        );
        await sendSignedWebhook(app, {
          eventId: `evt_self_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: selfPay.paymentId,
          amountCents: selfPay.amountCents,
        });

        const p3SelfAfter = OrderDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${selfOrder.orderId}`,
              cookies: { [SESSION_COOKIE_NAME]: p3CookieFresh },
            })
          ).json(),
        ).order;
        expect(p3SelfAfter.viewerRole).toBe(OrderViewerRole.SELF);
        expect(p3SelfAfter.receiptId).toMatch(/^rcpt_/);
        expect(p3SelfAfter.giftClaimStatus).toBeNull();

        // 5. Test controls: auth, clock get/advance/reset WARN logs, players, invariants
        expect((await app.inject({ method: 'GET', url: '/__test/clock' })).statusCode).toBe(401);
        expect(
          (
            await app.inject({
              method: 'GET',
              url: '/__test/clock',
              headers: { 'x-test-token': 'wrong-token' },
            })
          ).statusCode,
        ).toBe(401);

        const clockBeforeReset = TestClockResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: '/__test/clock',
              headers: { 'x-test-token': TEST_TOKEN },
            })
          ).json(),
        );
        expect(clockBeforeReset.offsetMs).toBeGreaterThan(0);

        const resetRes = TestClockResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: '/__test/clock/reset',
              headers: { 'x-test-token': TEST_TOKEN },
            })
          ).json(),
        );
        expect(resetRes.offsetMs).toBe(0);

        const allWarnLogs = logChunks
          .join('')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l) as Record<string, unknown>);
        expect(allWarnLogs.some((l) => l.event === 'test.clock_advanced' && l.level === 40)).toBe(
          true,
        );
        expect(allWarnLogs.some((l) => l.event === 'test.clock_reset' && l.level === 40)).toBe(
          true,
        );

        const createdPlayers = TestCreatePlayersResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: '/__test/players',
              headers: { 'x-test-token': TEST_TOKEN },
              payload: { count: 2, prefix: 'tc' },
            })
          ).json(),
        );
        expect(createdPlayers.players).toHaveLength(2);
        const newCookie = createdPlayers.players[0]!.cookie.split('=')[1]!;
        const meRes = await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          cookies: { [SESSION_COOKIE_NAME]: newCookie },
        });
        expect(meRes.statusCode).toBe(200);

        const invOk = OfferInvariantsResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/__test/invariants/${offer.id}`,
              headers: { 'x-test-token': TEST_TOKEN },
            })
          ).json(),
        );
        expect(invOk.ok).toBe(true);
        expect(invOk.diffs).toEqual([]);

        const invMissing = await app.inject({
          method: 'GET',
          url: `/__test/invariants/${randomUUID()}`,
          headers: { 'x-test-token': TEST_TOKEN },
        });
        expect(invMissing.statusCode).toBe(404);
      } finally {
        await app.close();
      }
    });

    it('does not mount /__test/* routes when TEST_CONTROLS=false', async () => {
      const clock = new ControllableClock();
      const app = buildServer({
        config: makeConfig(dbUrl, {
          LOG_LEVEL: 'silent',
          TEST_CONTROLS: false,
          TEST_CONTROL_TOKEN: undefined,
        }),
        pool,
        clock,
        version: '0.1.0',
      });

      try {
        const res = await app.inject({
          method: 'GET',
          url: '/__test/clock',
          headers: { 'x-test-token': TEST_TOKEN },
        });
        expect(res.statusCode).toBe(404);
      } finally {
        await app.close();
      }
    });
  },
);
