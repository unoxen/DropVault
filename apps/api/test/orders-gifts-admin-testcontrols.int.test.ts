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
  WebhookEventResult,
  WebhookEventType,
} from '@dropvault/shared';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE_NAME } from '../src/auth/sessions.js';
import { ControllableClock } from '../src/clock.js';
import type { AppConfig } from '../src/config.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPool } from '../src/db/pool.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer } from '../src/http/server.js';
import { signWebhookHeader } from '../src/payments/signing.js';
import { getTestDatabaseUrl } from './helpers/db-env.js';

const databaseUrl = getTestDatabaseUrl('orders-gifts-admin-testcontrols.int.test.ts');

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

describe.skipIf(!databaseUrl)(
  'Orders, gifts, admin orders/reconcile & test controls integration',
  () => {
    const suffix = randomUUID().replace(/-/g, '');
    const dbName = `dropvault_gifts_${suffix}`;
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
      clock: ControllableClock,
      overrides: { title?: string; totalStock?: number; perPlayerLimit?: number } = {},
    ) {
      const gameId = (await pool.query<{ id: string }>('SELECT id FROM games LIMIT 1')).rows[0]!.id;
      const nowMs = clock.now().getTime();
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/offers',
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
        payload: {
          gameId,
          title: overrides.title ?? `Test Offer ${randomUUID().slice(0, 8)}`,
          description: 'Integration drop',
          category: 'bundle',
          priceCents: 3999,
          stockType: 'numbered',
          totalStock: overrides.totalStock ?? 10,
          perPlayerLimit: overrides.perPlayerLimit ?? 2,
          opensAt: new Date(nowMs - 60_000).toISOString(),
          endsAt: new Date(nowMs + 200 * 3_600_000).toISOString(),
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

    it('enforces gift visibility, recipient limit, gift.link_issued log, wrong-user claim safety, expired link, and late-refunded gift', async () => {
      const clock = new ControllableClock();
      const logChunks: string[] = [];
      const loggerStream = new Writable({
        write(chunk, _enc, cb) {
          logChunks.push(String(chunk));
          cb();
        },
      });

      const app = buildServer({
        config: makeConfig(dbUrl, { LOG_LEVEL: 'info' }),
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

        const offer = await createLiveNumberedOffer(app, adminCookie, clock, {
          title: 'Gift Integration Drop',
          totalStock: 10,
          perPlayerLimit: 2,
        });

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

        // Gift claim validation & unknown token checks
        const emptyClaim = await app.inject({
          method: 'POST',
          url: '/api/gifts/claim',
          cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
          payload: { token: '   ' },
        });
        expect(emptyClaim.statusCode).toBe(400);
        expect(ErrorBody.parse(emptyClaim.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

        const unknownClaim = await app.inject({
          method: 'POST',
          url: '/api/gifts/claim',
          cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
          payload: { token: 'nonexistent-gift-token-value' },
        });
        expect(unknownClaim.statusCode).toBe(404);
        expect(ErrorBody.parse(unknownClaim.json()).code).toBe(ErrorCode.GIFT_LINK_INVALID);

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

        const whLate = await sendSignedWebhook(app, {
          eventId: `evt_late_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: payLate.paymentId,
          amountCents: payLate.amountCents,
        });
        expect(WebhookAckResponse.parse(whLate.json()).result).toBe('late_refund');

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

        // 3. Expired unclaimed gift link (#7)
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
        const whGift2 = await sendSignedWebhook(app, {
          eventId: `evt_g2_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: pay2.paymentId,
          amountCents: pay2.amountCents,
        });
        expect(whGift2.statusCode).toBe(200);
        expect(WebhookAckResponse.parse(whGift2.json()).result).toBe(WebhookEventResult.APPLIED);

        const logLines2 = logChunks
          .join('')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        const gift2Log = logLines2.find(
          (entry) => entry.event === 'gift.link_issued' && entry.orderId === gift2.orderId,
        )!;
        const token2 = String(gift2Log.claimUrl).split('/gift/')[1]!;

        // Advance clock past GIFT_CLAIM_TTL_HOURS (72h) and re-login
        await app.inject({
          method: 'POST',
          url: '/__test/clock/advance',
          headers: { 'x-test-token': TEST_TOKEN },
          payload: { ms: 72 * 3_600_000 },
        });

        const p1CookieFresh = await login(app, 'player1', 'player1234');
        const p2CookieFresh = await login(app, 'player2', 'player1234');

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
      } finally {
        await app.close();
      }
    });

    it('shapes self-purchases properly and enforces 400/404 boundaries on orders and receipts', async () => {
      const clock = new ControllableClock();
      const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

      try {
        const adminCookie = await login(app, 'admin', 'admin1234');
        const p1Cookie = await login(app, 'player1', 'player1234');
        const p3Cookie = await login(app, 'player3', 'player1234');

        const offer = await createLiveNumberedOffer(app, adminCookie, clock, {
          title: 'Self Purchase Drop',
          totalStock: 5,
          perPlayerLimit: 2,
        });

        const selfOrder = ReserveOrderResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/offers/${offer.id}/reserve`,
              cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
              headers: { 'idempotency-key': randomUUID() },
              payload: { serials: [1] },
            })
          ).json(),
        );
        expect(selfOrder.isGift).toBe(false);

        const p3SelfBefore = OrderDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${selfOrder.orderId}`,
              cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
            })
          ).json(),
        ).order;
        expect(p3SelfBefore.viewerRole).toBe(OrderViewerRole.SELF);
        expect(p3SelfBefore.counterparty).toBeNull();
        expect(p3SelfBefore.receiptId).toBeNull();
        expect(p3SelfBefore.giftClaimStatus).toBeNull();

        // Another player gets 404; invalid UUID gets 400; missing order gets 404; missing receipt gets 404
        expect(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${selfOrder.orderId}`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).statusCode,
        ).toBe(404);
        expect(
          (
            await app.inject({
              method: 'GET',
              url: '/api/orders/not-a-uuid',
              cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
            })
          ).statusCode,
        ).toBe(400);
        expect(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${randomUUID()}`,
              cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
            })
          ).statusCode,
        ).toBe(404);
        expect(
          (
            await app.inject({
              method: 'GET',
              url: '/api/receipts/rcpt_does_not_exist',
              cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
            })
          ).statusCode,
        ).toBe(404);

        const selfPay = CheckoutResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/orders/${selfOrder.orderId}/checkout`,
              cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
            })
          ).json(),
        );
        const whSelf = await sendSignedWebhook(app, {
          eventId: `evt_self_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: selfPay.paymentId,
          amountCents: selfPay.amountCents,
        });
        expect(whSelf.statusCode).toBe(200);
        expect(WebhookAckResponse.parse(whSelf.json()).result).toBe(WebhookEventResult.APPLIED);

        const p3SelfAfter = OrderDetailResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/orders/${selfOrder.orderId}`,
              cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
            })
          ).json(),
        ).order;
        expect(p3SelfAfter.viewerRole).toBe(OrderViewerRole.SELF);
        expect(p3SelfAfter.receiptId).toMatch(/^rcpt_/);
        expect(p3SelfAfter.giftClaimStatus).toBeNull();

        const p3List = MyOrdersResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: '/api/orders',
              cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
            })
          ).json(),
        );
        expect(p3List.items.some((o) => o.id === selfOrder.orderId)).toBe(true);
      } finally {
        await app.close();
      }
    });

    it('supports admin orders filters/pagination, stock reconcile, and detects corrupted invariants via computeOfferInvariants', async () => {
      const clock = new ControllableClock();
      const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

      try {
        const adminCookie = await login(app, 'admin', 'admin1234');
        const p1Cookie = await login(app, 'player1', 'player1234');
        const p2Cookie = await login(app, 'player2', 'player1234');
        const p3Cookie = await login(app, 'player3', 'player1234');

        const offer = await createLiveNumberedOffer(app, adminCookie, clock, {
          title: 'Admin Orders Drop',
          totalStock: 6,
          perPlayerLimit: 2,
        });

        // Create 3 orders on the offer (1 confirmed, 1 expired+late_refund, 1 reserved)
        const o1 = ReserveOrderResponse.parse(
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
        const pay1 = CheckoutResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/orders/${o1.orderId}/checkout`,
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).json(),
        );
        const whAdm1 = await sendSignedWebhook(app, {
          eventId: `evt_adm1_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: pay1.paymentId,
          amountCents: pay1.amountCents,
        });
        expect(whAdm1.statusCode).toBe(200);
        expect(WebhookAckResponse.parse(whAdm1.json()).result).toBe(WebhookEventResult.APPLIED);

        const o2 = ReserveOrderResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/offers/${offer.id}/reserve`,
              cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
              headers: { 'idempotency-key': randomUUID() },
              payload: { serials: [2] },
            })
          ).json(),
        );
        const pay2 = CheckoutResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/orders/${o2.orderId}/checkout`,
              cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
            })
          ).json(),
        );
        clock.advance(420_000);
        const whAdm2 = await sendSignedWebhook(app, {
          eventId: `evt_adm2_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: pay2.paymentId,
          amountCents: pay2.amountCents,
        });
        expect(whAdm2.statusCode).toBe(200);
        expect(WebhookAckResponse.parse(whAdm2.json()).result).toBe(WebhookEventResult.LATE_REFUND);

        const o3 = ReserveOrderResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/offers/${offer.id}/reserve`,
              cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
              headers: { 'idempotency-key': randomUUID() },
              payload: { serials: [3] },
            })
          ).json(),
        );

        // Non-admin gets 403; invalid filter gets 400
        expect(
          (
            await app.inject({
              method: 'GET',
              url: '/api/admin/orders',
              cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
            })
          ).statusCode,
        ).toBe(403);
        expect(
          (
            await app.inject({
              method: 'GET',
              url: '/api/admin/orders?offerId=not-a-uuid',
              cookies: { [SESSION_COOKIE_NAME]: adminCookie },
            })
          ).statusCode,
        ).toBe(400);

        // Pagination check (pageSize=2 -> page 1 has 2, page 2 has 1)
        const page1 = AdminOrdersResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/admin/orders?offerId=${offer.id}&page=1&pageSize=2`,
              cookies: { [SESSION_COOKIE_NAME]: adminCookie },
            })
          ).json(),
        );
        const page2 = AdminOrdersResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/admin/orders?offerId=${offer.id}&page=2&pageSize=2`,
              cookies: { [SESSION_COOKIE_NAME]: adminCookie },
            })
          ).json(),
        );
        expect(page1.total).toBe(3);
        expect(page1.items).toHaveLength(2);
        expect(page2.items).toHaveLength(1);
        const seenIds = new Set([...page1.items, ...page2.items].map((i) => i.id));
        expect(seenIds).toEqual(new Set([o1.orderId, o2.orderId, o3.orderId]));

        // Filter by status & paymentStatus
        const filtered = AdminOrdersResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/admin/orders?offerId=${offer.id}&status=expired&paymentStatus=refund_pending`,
              cookies: { [SESSION_COOKIE_NAME]: adminCookie },
            })
          ).json(),
        );
        expect(filtered.total).toBe(1);
        expect(filtered.items[0]?.id).toBe(o2.orderId);
        expect(filtered.items[0]?.refundedLate).toBe(true);
        expect(filtered.items[0]?.webhookEvents[0]?.result).toBe('late_refund');

        // Clean stock reconcile -> ok: true
        const cleanStock = OfferStockResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/admin/offers/${offer.id}/stock`,
              cookies: { [SESSION_COOKIE_NAME]: adminCookie },
            })
          ).json(),
        );
        expect(cleanStock.reconcile).toEqual({ ok: true, diffs: [] });

        // Fault-detection check: corrupt offer counters and confirm computeOfferInvariants detects every mismatch
        await pool.query(
          `UPDATE offers SET available_count = available_count + 1, reserved_count = reserved_count - 1 WHERE id = $1`,
          [offer.id],
        );
        const corruptedInv = OfferInvariantsResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/__test/invariants/${offer.id}`,
              headers: { 'x-test-token': TEST_TOKEN },
            })
          ).json(),
        );
        expect(corruptedInv.ok).toBe(false);
        expect(corruptedInv.diffs.some((d) => d.includes('reserved vs orders'))).toBe(true);
        expect(corruptedInv.diffs.some((d) => d.includes('units_available'))).toBe(true);

        const corruptedAdminStock = OfferStockResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/api/admin/offers/${offer.id}/stock`,
              cookies: { [SESSION_COOKIE_NAME]: adminCookie },
            })
          ).json(),
        );
        expect(corruptedAdminStock.reconcile.ok).toBe(false);
        expect(corruptedAdminStock.reconcile.diffs.length).toBeGreaterThan(0);
      } finally {
        await app.close();
      }
    });

    it('enforces /__test/* auth, validation, WARN logging, player provisioning, and unmounted 404 when TEST_CONTROLS=false', async () => {
      const clock = new ControllableClock();
      const logChunks: string[] = [];
      const loggerStream = new Writable({
        write(chunk, _enc, cb) {
          logChunks.push(String(chunk));
          cb();
        },
      });

      const app = buildServer({
        config: makeConfig(dbUrl, { LOG_LEVEL: 'info' }),
        pool,
        clock,
        version: '0.1.0',
        loggerStream,
      });

      try {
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

        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/__test/clock/advance',
              headers: { 'x-test-token': TEST_TOKEN },
              payload: { ms: 0 },
            })
          ).statusCode,
        ).toBe(400);

        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/__test/players',
              headers: { 'x-test-token': TEST_TOKEN },
              payload: { count: 0 },
            })
          ).statusCode,
        ).toBe(400);

        const adv = TestClockAdvanceResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: '/__test/clock/advance',
              headers: { 'x-test-token': TEST_TOKEN },
              payload: { ms: 5_000 },
            })
          ).json(),
        );
        expect(adv.offsetMs).toBe(5_000);

        const got = TestClockResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: '/__test/clock',
              headers: { 'x-test-token': TEST_TOKEN },
            })
          ).json(),
        );
        expect(got.offsetMs).toBe(5_000);

        const reset = TestClockResponse.parse(
          (
            await app.inject({
              method: 'POST',
              url: '/__test/clock/reset',
              headers: { 'x-test-token': TEST_TOKEN },
            })
          ).json(),
        );
        expect(reset.offsetMs).toBe(0);

        const allLogs = logChunks
          .join('')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l) as Record<string, unknown>);
        expect(allLogs.some((l) => l.event === 'test.clock_advanced' && l.level === 40)).toBe(true);
        expect(allLogs.some((l) => l.event === 'test.clock_reset' && l.level === 40)).toBe(true);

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
        expect(
          (
            await app.inject({
              method: 'GET',
              url: '/api/auth/me',
              cookies: { [SESSION_COOKIE_NAME]: newCookie },
            })
          ).statusCode,
        ).toBe(200);

        expect(
          (
            await app.inject({
              method: 'GET',
              url: `/__test/invariants/${randomUUID()}`,
              headers: { 'x-test-token': TEST_TOKEN },
            })
          ).statusCode,
        ).toBe(404);
      } finally {
        await app.close();
      }

      // Disabled TEST_CONTROLS -> unmounted (404)
      const disabledApp = buildServer({
        config: makeConfig(dbUrl, {
          LOG_LEVEL: 'silent',
          TEST_CONTROLS: false,
          TEST_CONTROL_TOKEN: undefined,
        }),
        pool,
        clock: new ControllableClock(),
        version: '0.1.0',
      });
      try {
        expect(
          (
            await disabledApp.inject({
              method: 'GET',
              url: '/__test/clock',
              headers: { 'x-test-token': TEST_TOKEN },
            })
          ).statusCode,
        ).toBe(404);
      } finally {
        await disabledApp.close();
      }
    });

    it('rejects anonymous callers with 401 UNAUTHORIZED across protected order, receipt, gift, and admin endpoints', async () => {
      const clock = new ControllableClock();
      const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

      try {
        const cases: Array<{
          method: 'GET' | 'POST';
          url: string;
          payload?: Record<string, unknown>;
        }> = [
          { method: 'POST', url: `/api/orders/${randomUUID()}/checkout` },
          { method: 'GET', url: '/api/orders' },
          { method: 'GET', url: `/api/orders/${randomUUID()}` },
          { method: 'GET', url: '/api/receipts/rcpt_missing_anon' },
          { method: 'POST', url: '/api/gifts/claim', payload: { token: 'some-token' } },
          { method: 'GET', url: '/api/admin/orders' },
        ];

        for (const c of cases) {
          const res = await app.inject({
            method: c.method,
            url: c.url,
            ...(c.payload ? { payload: c.payload } : {}),
          });
          expect(res.statusCode).toBe(401);
          expect(ErrorBody.parse(res.json()).code).toBe(ErrorCode.UNAUTHORIZED);
        }
      } finally {
        await app.close();
      }
    });

    it('handles concurrent double-claim of a gift token as [200, 409 ALREADY_CLAIMED]', async () => {
      const clock = new ControllableClock();
      const logChunks: string[] = [];
      const loggerStream = new Writable({
        write(chunk, _enc, cb) {
          logChunks.push(String(chunk));
          cb();
        },
      });
      const app = buildServer({
        config: makeConfig(dbUrl, { LOG_LEVEL: 'info' }),
        pool,
        clock,
        version: '0.1.0',
        loggerStream,
      });

      try {
        const adminCookie = await login(app, 'admin', 'admin1234');
        const p1Cookie = await login(app, 'player1', 'player1234');
        const p2Cookie = await login(app, 'player2', 'player1234');

        const offer = await createLiveNumberedOffer(app, adminCookie, clock, {
          title: 'Concurrent Gift Claim Drop',
          totalStock: 3,
          perPlayerLimit: 2,
        });

        const giftRes = await app.inject({
          method: 'POST',
          url: `/api/offers/${offer.id}/reserve`,
          cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          headers: { 'idempotency-key': randomUUID() },
          payload: { serials: [1], recipientUsername: 'player2' },
        });
        expect(giftRes.statusCode).toBe(201);
        const giftOrder = ReserveOrderResponse.parse(giftRes.json());

        const payRes = await app.inject({
          method: 'POST',
          url: `/api/orders/${giftOrder.orderId}/checkout`,
          cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        });
        expect(payRes.statusCode).toBe(201);
        const pay = CheckoutResponse.parse(payRes.json());

        const whRes = await sendSignedWebhook(app, {
          eventId: `evt_dbl_claim_${randomUUID()}`,
          type: WebhookEventType.PAYMENT_SUCCEEDED,
          paymentId: pay.paymentId,
          amountCents: pay.amountCents,
        });
        expect(whRes.statusCode).toBe(200);
        expect(WebhookAckResponse.parse(whRes.json()).result).toBe(WebhookEventResult.APPLIED);

        const giftLog = logChunks
          .join('')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as Record<string, unknown>)
          .find(
            (entry) => entry.event === 'gift.link_issued' && entry.orderId === giftOrder.orderId,
          );
        expect(giftLog).toBeDefined();
        const rawToken = String(giftLog!.claimUrl).split('/gift/')[1]!;

        const [c1, c2] = await Promise.all([
          app.inject({
            method: 'POST',
            url: '/api/gifts/claim',
            cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
            payload: { token: rawToken },
          }),
          app.inject({
            method: 'POST',
            url: '/api/gifts/claim',
            cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
            payload: { token: rawToken },
          }),
        ]);

        const sorted = [c1, c2].sort((a, b) => a.statusCode - b.statusCode);
        expect(sorted.map((r) => r.statusCode)).toEqual([200, 409]);
        const claimed = ClaimGiftResponse.parse(sorted[0]!.json());
        expect(claimed.orderId).toBe(giftOrder.orderId);
        expect(ErrorBody.parse(sorted[1]!.json()).code).toBe(ErrorCode.ALREADY_CLAIMED);
      } finally {
        await app.close();
      }
    });

    it('enforces recipient perPlayerLimit under parallel multi-buyer gift reserves', async () => {
      const clock = new ControllableClock();
      const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

      try {
        const adminCookie = await login(app, 'admin', 'admin1234');
        const offer = await createLiveNumberedOffer(app, adminCookie, clock, {
          title: 'Parallel Multi-Buyer Gift Limit Drop',
          totalStock: 10,
          perPlayerLimit: 2,
        });

        const buyersRes = await app.inject({
          method: 'POST',
          url: '/__test/players',
          headers: { 'x-test-token': TEST_TOKEN },
          payload: { count: 6, prefix: 'gift_buyer' },
        });
        expect(buyersRes.statusCode).toBe(201);
        const buyers = TestCreatePlayersResponse.parse(buyersRes.json()).players;

        const responses = await Promise.all(
          buyers.map((buyer) =>
            app.inject({
              method: 'POST',
              url: `/api/offers/${offer.id}/reserve`,
              cookies: { [SESSION_COOKIE_NAME]: buyer.cookie.split('=')[1]! },
              headers: { 'idempotency-key': randomUUID() },
              payload: { quantity: 1, recipientUsername: 'player2' },
            }),
          ),
        );

        expect(responses.every((r) => r.statusCode < 500)).toBe(true);
        const wins = responses.filter((r) => r.statusCode === 201);
        const conflicts = responses.filter((r) => r.statusCode === 409);

        expect(wins).toHaveLength(2);
        expect(conflicts).toHaveLength(4);
        for (const w of wins) {
          expect(ReserveOrderResponse.parse(w.json()).isGift).toBe(true);
        }
        for (const c of conflicts) {
          expect(ErrorBody.parse(c.json()).code).toBe(ErrorCode.LIMIT_EXCEEDED);
        }

        const inv = OfferInvariantsResponse.parse(
          (
            await app.inject({
              method: 'GET',
              url: `/__test/invariants/${offer.id}`,
              headers: { 'x-test-token': TEST_TOKEN },
            })
          ).json(),
        );
        expect(inv.ok).toBe(true);
        expect(inv.diffs).toEqual([]);
        expect(inv.recomputed.usageHeld).toBe(2);
        expect(inv.recomputed.ordersReserved).toBe(2);
      } finally {
        await app.close();
      }
    });
  },
);
