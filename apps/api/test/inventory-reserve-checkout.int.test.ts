import { createHmac, randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  CheckoutResponse,
  ErrorBody,
  ErrorCode,
  OfferInvariantsResponse,
  OfferSummaryDto,
  ReserveOrderResponse,
  TestCreatePlayersResponse,
  WebhookAckResponse,
  WebhookEventResult,
  buildCheckoutPayUrlCanonical,
} from '@dropvault/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE_NAME } from '../src/auth/sessions.js';
import { ControllableClock, type Clock } from '../src/clock.js';
import type { AppConfig } from '../src/config.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPool } from '../src/db/pool.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer } from '../src/http/server.js';
import { signWebhookHeader } from '../src/payments/signing.js';
import { getTestDatabaseUrl } from './helpers/db-env.js';

const databaseUrl = getTestDatabaseUrl('inventory-reserve-checkout.int.test.ts');

const WEBHOOK_SECRET = 'a'.repeat(32);
const TEST_TOKEN = 'c'.repeat(32);

function makeConfig(dbUrl: string): AppConfig {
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
  };
}

function extractSessionCookie(setCookie: string | string[] | undefined): string {
  const cookieStr = Array.isArray(setCookie) ? setCookie[0]! : String(setCookie);
  return cookieStr.split(';')[0]!.split('=')[1]!;
}

describe.skipIf(!databaseUrl)('Inventory reserve & checkout integration', () => {
  const suffix = randomUUID().replace(/-/g, '');
  const dbName = `dropvault_inv_${suffix}`;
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

  async function createOffer(
    app: ReturnType<typeof buildServer>,
    adminCookie: string,
    clock: ControllableClock,
    overrides: {
      title: string;
      stockType: 'pooled' | 'numbered';
      totalStock: number;
      perPlayerLimit: number;
      opensOffsetMs?: number;
      endsOffsetMs?: number;
    },
  ) {
    const gameId = (await pool.query<{ id: string }>('SELECT id FROM games LIMIT 1')).rows[0]!.id;
    const nowMs = clock.now().getTime();
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/offers',
      cookies: { [SESSION_COOKIE_NAME]: adminCookie },
      payload: {
        gameId,
        title: overrides.title,
        description: 'Integration test drop',
        category: 'skin',
        priceCents: 1999,
        stockType: overrides.stockType,
        totalStock: overrides.totalStock,
        perPlayerLimit: overrides.perPlayerLimit,
        opensAt: new Date(nowMs + (overrides.opensOffsetMs ?? -60_000)).toISOString(),
        endsAt: new Date(nowMs + (overrides.endsOffsetMs ?? 3_600_000)).toISOString(),
      },
    });
    expect(res.statusCode).toBe(201);
    return OfferSummaryDto.parse(res.json());
  }

  it('handles pooled reserve happy path, oversell, window errors, idempotency (seq + parallel), and checkout', async () => {
    const clock = new ControllableClock();
    const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const p2Cookie = await login(app, 'player2', 'player1234');

      // Anonymous -> 401
      const anonRes = await app.inject({
        method: 'POST',
        url: `/api/offers/${randomUUID()}/reserve`,
        headers: { 'idempotency-key': randomUUID() },
        payload: { quantity: 1 },
      });
      expect(anonRes.statusCode).toBe(401);

      const livePooled = await createOffer(app, adminCookie, clock, {
        title: 'Pooled Live',
        stockType: 'pooled',
        totalStock: 3,
        perPlayerLimit: 3,
      });

      // Missing/invalid Idempotency-Key -> 400
      const noKey = await app.inject({
        method: 'POST',
        url: `/api/offers/${livePooled.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        payload: { quantity: 1 },
      });
      expect(noKey.statusCode).toBe(400);
      expect(ErrorBody.parse(noKey.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

      const badKey = await app.inject({
        method: 'POST',
        url: `/api/offers/${livePooled.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': 'not-a-uuid' },
        payload: { quantity: 1 },
      });
      expect(badKey.statusCode).toBe(400);

      // Serials on pooled offer -> 400
      const pooledSerials = await app.inject({
        method: 'POST',
        url: `/api/offers/${livePooled.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { serials: [1] },
      });
      expect(pooledSerials.statusCode).toBe(400);

      // Unknown offer -> 404
      const unknownOffer = await app.inject({
        method: 'POST',
        url: `/api/offers/${randomUUID()}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { quantity: 1 },
      });
      expect(unknownOffer.statusCode).toBe(404);

      // Upcoming & ended -> 409 NOT_LIVE
      const upcoming = await createOffer(app, adminCookie, clock, {
        title: 'Upcoming Drop',
        stockType: 'pooled',
        totalStock: 5,
        perPlayerLimit: 2,
        opensOffsetMs: 300_000,
        endsOffsetMs: 900_000,
      });
      const upcomingRes = await app.inject({
        method: 'POST',
        url: `/api/offers/${upcoming.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { quantity: 1 },
      });
      expect(upcomingRes.statusCode).toBe(409);
      expect(ErrorBody.parse(upcomingRes.json()).code).toBe(ErrorCode.NOT_LIVE);

      const ended = await createOffer(app, adminCookie, clock, {
        title: 'Ended Drop',
        stockType: 'pooled',
        totalStock: 5,
        perPlayerLimit: 2,
        opensOffsetMs: -900_000,
        endsOffsetMs: -1_000,
      });
      const endedRes = await app.inject({
        method: 'POST',
        url: `/api/offers/${ended.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { quantity: 1 },
      });
      expect(endedRes.statusCode).toBe(409);
      expect(ErrorBody.parse(endedRes.json()).code).toBe(ErrorCode.NOT_LIVE);

      // Parallel idempotent reserve replay (same buyer + same Idempotency-Key)
      const idemKey = randomUUID();
      const [r1, r2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/offers/${livePooled.id}/reserve`,
          cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          headers: { 'idempotency-key': idemKey },
          payload: { quantity: 1 },
        }),
        app.inject({
          method: 'POST',
          url: `/api/offers/${livePooled.id}/reserve`,
          cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          headers: { 'idempotency-key': idemKey },
          payload: { quantity: 1 },
        }),
      ]);
      expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 201]);
      const o1 = ReserveOrderResponse.parse(r1.json());
      const o2 = ReserveOrderResponse.parse(r2.json());
      expect(o1.orderId).toBe(o2.orderId);
      expect(o1.quantity).toBe(1);
      expect(o1.serials).toBeNull();

      // Sequential replay returns 200 with same orderId
      const r3 = await app.inject({
        method: 'POST',
        url: `/api/offers/${livePooled.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': idemKey },
        payload: { quantity: 1 },
      });
      expect(r3.statusCode).toBe(200);
      expect(ReserveOrderResponse.parse(r3.json()).orderId).toBe(o1.orderId);

      // Reusing same Idempotency-Key on different offer or different quantity -> 409 CONFLICT
      const sameOfferDiffQty = await app.inject({
        method: 'POST',
        url: `/api/offers/${livePooled.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': idemKey },
        payload: { quantity: 2 },
      });
      expect(sameOfferDiffQty.statusCode).toBe(409);
      expect(ErrorBody.parse(sameOfferDiffQty.json()).code).toBe(ErrorCode.CONFLICT);

      const otherPooled = await createOffer(app, adminCookie, clock, {
        title: 'Other Pooled',
        stockType: 'pooled',
        totalStock: 5,
        perPlayerLimit: 2,
      });
      const conflictRes = await app.inject({
        method: 'POST',
        url: `/api/offers/${otherPooled.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': idemKey },
        payload: { quantity: 1 },
      });
      expect(conflictRes.statusCode).toBe(409);
      expect(ErrorBody.parse(conflictRes.json()).code).toBe(ErrorCode.CONFLICT);

      // Oversell remaining 2 units when asking for 3 -> 409 SOLD_OUT
      const oversellRes = await app.inject({
        method: 'POST',
        url: `/api/offers/${livePooled.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { quantity: 3 },
      });
      expect(oversellRes.statusCode).toBe(409);
      expect(ErrorBody.parse(oversellRes.json()).code).toBe(ErrorCode.SOLD_OUT);

      // Checkout happy path + parallel double-click + sequential replay + unauthorized 404
      const [co1, co2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/orders/${o1.orderId}/checkout`,
          cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        }),
        app.inject({
          method: 'POST',
          url: `/api/orders/${o1.orderId}/checkout`,
          cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        }),
      ]);
      expect([co1.statusCode, co2.statusCode].sort()).toEqual([200, 201]);
      const pco1 = CheckoutResponse.parse(co1.json());
      const pco2 = CheckoutResponse.parse(co2.json());
      expect(pco1.paymentId).toBe(pco2.paymentId);

      // Verify payUrl signature matches canonical format
      const payUrl = new URL(pco1.payUrl);
      const canonical = buildCheckoutPayUrlCanonical({
        paymentId: payUrl.searchParams.get('paymentId')!,
        orderId: payUrl.searchParams.get('orderId')!,
        amountCents: Number(payUrl.searchParams.get('amountCents')),
        expiresAt: payUrl.searchParams.get('expiresAt')!,
        returnUrl: payUrl.searchParams.get('returnUrl')!,
      });
      const expectedSig = createHmac('sha256', WEBHOOK_SECRET)
        .update(canonical, 'utf8')
        .digest('hex');
      expect(payUrl.searchParams.get('sig')).toBe(expectedSig);

      // Unauthorized player gets 404 on checkout
      const unauthCheckout = await app.inject({
        method: 'POST',
        url: `/api/orders/${o1.orderId}/checkout`,
        cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
      });
      expect(unauthCheckout.statusCode).toBe(404);

      // Check invariants via /__test/invariants
      const invRes = await app.inject({
        method: 'GET',
        url: `/__test/invariants/${livePooled.id}`,
        headers: { 'x-test-token': TEST_TOKEN },
      });
      expect(invRes.statusCode).toBe(200);
      const inv = OfferInvariantsResponse.parse(invRes.json());
      expect(inv.ok).toBe(true);
      expect(inv.counters).toEqual({ total: 3, available: 2, reserved: 1, sold: 0 });
      expect(inv.recomputed.usageHeld).toBe(1);

      // Advance clock past RESERVATION_TTL_SECONDS BEFORE sweeper runs -> checkout returns 409 EXPIRED
      clock.advance(420_000);
      const expiredCheckout = await app.inject({
        method: 'POST',
        url: `/api/orders/${o1.orderId}/checkout`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
      });
      expect(expiredCheckout.statusCode).toBe(409);
      expect(ErrorBody.parse(expiredCheckout.json()).code).toBe(ErrorCode.EXPIRED);
    } finally {
      await app.close();
    }
  });

  it('handles numbered serials all-or-nothing, any-available, out-of-range serial, and parallel contention', async () => {
    const clock = new ControllableClock();
    const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const p2Cookie = await login(app, 'player2', 'player1234');
      const p3Cookie = await login(app, 'player3', 'player1234');

      const offer = await createOffer(app, adminCookie, clock, {
        title: 'Numbered Collector Drop',
        stockType: 'numbered',
        totalStock: 10,
        perPlayerLimit: 4,
      });

      // Serial > totalStock -> 400
      const outOfRange = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { serials: [11] },
      });
      expect(outOfRange.statusCode).toBe(400);

      // Reserve serial #2 explicitly
      const resSerial2 = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { serials: [2] },
      });
      expect(resSerial2.statusCode).toBe(201);
      expect(ReserveOrderResponse.parse(resSerial2.json()).serials).toEqual([2]);

      // All-or-nothing: requesting [2, 5] fails with 409 SERIAL_TAKEN and serial 5 remains available!
      const partialFail = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { serials: [5, 2] },
      });
      expect(partialFail.statusCode).toBe(409);
      expect(ErrorBody.parse(partialFail.json()).code).toBe(ErrorCode.SERIAL_TAKEN);

      const unit5 = (
        await pool.query<{ status: string; order_id: string | null }>(
          'SELECT status, order_id FROM units WHERE offer_id = $1 AND serial = 5',
          [offer.id],
        )
      ).rows[0]!;
      expect(unit5).toEqual({ status: 'available', order_id: null });

      // "Any available" quantity: 2 picks lowest available serials [1, 3]
      const anyRes = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { quantity: 2 },
      });
      expect(anyRes.statusCode).toBe(201);
      expect(ReserveOrderResponse.parse(anyRes.json()).serials).toEqual([1, 3]);

      // Create 15 ephemeral players via /__test/players for parallel same-serial #4 contention
      const playersRes = await app.inject({
        method: 'POST',
        url: '/__test/players',
        headers: { 'x-test-token': TEST_TOKEN },
        payload: { count: 15, prefix: 'race' },
      });
      expect(playersRes.statusCode).toBe(201);
      const raceCookies = (playersRes.json() as { players: Array<{ cookie: string }> }).players.map(
        (p) => p.cookie.split('=')[1]!,
      );

      const sameSerialResults = await Promise.all(
        raceCookies.map((cookie) =>
          app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { serials: [4] },
          }),
        ),
      );

      const wins = sameSerialResults.filter((r) => r.statusCode === 201);
      const taken = sameSerialResults.filter(
        (r) => r.statusCode === 409 && ErrorBody.parse(r.json()).code === ErrorCode.SERIAL_TAKEN,
      );
      expect(wins).toHaveLength(1);
      expect(taken).toHaveLength(14);

      // 20 parallel requests from a first-time player (player3, no existing usage row) against limit=2
      const limitOffer = await createOffer(app, adminCookie, clock, {
        title: 'Limit Contention Offer',
        stockType: 'pooled',
        totalStock: 50,
        perPlayerLimit: 2,
      });

      const limitResults = await Promise.all(
        Array.from({ length: 20 }, () =>
          app.inject({
            method: 'POST',
            url: `/api/offers/${limitOffer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: p3Cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { quantity: 1 },
          }),
        ),
      );
      const limitWins = limitResults.filter((r) => r.statusCode === 201);
      const limitRejects = limitResults.filter(
        (r) => r.statusCode === 409 && ErrorBody.parse(r.json()).code === ErrorCode.LIMIT_EXCEEDED,
      );
      expect(limitWins).toHaveLength(2);
      expect(limitRejects).toHaveLength(18);

      // Verify invariants ok: true for both offers
      for (const oid of [offer.id, limitOffer.id]) {
        const invRes = await app.inject({
          method: 'GET',
          url: `/__test/invariants/${oid}`,
          headers: { 'x-test-token': TEST_TOKEN },
        });
        expect(invRes.statusCode).toBe(200);
        expect(OfferInvariantsResponse.parse(invRes.json()).ok).toBe(true);
      }

      // Parallel pooled stock oversell: 10 distinct players racing for 3 pooled units
      const pooledRaceOffer = await createOffer(app, adminCookie, clock, {
        title: 'Pooled Parallel Oversell',
        stockType: 'pooled',
        totalStock: 3,
        perPlayerLimit: 1,
      });
      const tenPlayersRes = await app.inject({
        method: 'POST',
        url: '/__test/players',
        headers: { 'x-test-token': TEST_TOKEN },
        payload: { count: 10, prefix: 'pooled_race' },
      });
      expect(tenPlayersRes.statusCode).toBe(201);
      const tenCookies = (
        tenPlayersRes.json() as { players: Array<{ cookie: string }> }
      ).players.map((p) => p.cookie.split('=')[1]!);

      const pooledRaceResults = await Promise.all(
        tenCookies.map((cookie) =>
          app.inject({
            method: 'POST',
            url: `/api/offers/${pooledRaceOffer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: cookie },
            headers: { 'idempotency-key': randomUUID() },
            payload: { quantity: 1 },
          }),
        ),
      );
      expect(pooledRaceResults.filter((r) => r.statusCode === 201)).toHaveLength(3);
      expect(
        pooledRaceResults.filter(
          (r) => r.statusCode === 409 && ErrorBody.parse(r.json()).code === ErrorCode.SOLD_OUT,
        ),
      ).toHaveLength(7);

      const pooledRaceInv = OfferInvariantsResponse.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/__test/invariants/${pooledRaceOffer.id}`,
            headers: { 'x-test-token': TEST_TOKEN },
          })
        ).json(),
      );
      expect(pooledRaceInv.ok).toBe(true);
      expect(pooledRaceInv.counters).toEqual({ total: 3, available: 0, reserved: 3, sold: 0 });
    } finally {
      await app.close();
    }
  });

  it('enforces exact window/expiry boundaries, recipient lookup errors, serial/recipient idempotency mismatches, numbered SOLD_OUT, and checkout CONFLICT states', async () => {
    let fixedNowMs = new Date('2027-03-01T12:00:00.000Z').getTime();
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
      const p2Cookie = await login(app, 'player2', 'player1234');
      const gameId = (await pool.query<{ id: string }>('SELECT id FROM games LIMIT 1')).rows[0]!.id;

      // Create numbered offer whose opensAt is exact fixedNowMs and endsAt is fixedNowMs + 60_000
      const opensAtIso = new Date(fixedNowMs).toISOString();
      const endsAtIso = new Date(fixedNowMs + 60_000).toISOString();
      const offer = OfferSummaryDto.parse(
        (
          await app.inject({
            method: 'POST',
            url: '/api/admin/offers',
            cookies: { [SESSION_COOKIE_NAME]: adminCookie },
            payload: {
              gameId,
              title: 'Boundary Offer',
              description: 'Exact boundary check',
              category: 'skin',
              priceCents: 1500,
              stockType: 'numbered',
              totalStock: 3,
              perPlayerLimit: 3,
              opensAt: opensAtIso,
              endsAt: endsAtIso,
            },
          })
        ).json(),
      );

      // Unknown recipientUsername / recipientId -> 400 VALIDATION_FAILED
      const badUsername = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { quantity: 1, recipientUsername: 'no_such_player' },
      });
      expect(badUsername.statusCode).toBe(400);
      expect(ErrorBody.parse(badUsername.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

      const badUserId = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { quantity: 1, recipientId: randomUUID() },
      });
      expect(badUserId.statusCode).toBe(400);
      expect(ErrorBody.parse(badUserId.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

      // Exact opensAt boundary (now === opensAt) -> 201
      const serialKey = randomUUID();
      const rOpen = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': serialKey },
        payload: { serials: [1] },
      });
      expect(rOpen.statusCode).toBe(201);
      const ord1 = ReserveOrderResponse.parse(rOpen.json());

      // Idempotency mismatch on serials ([1] vs [2]) and recipientUsername (self vs player2) -> 409 CONFLICT
      const diffSerial = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': serialKey },
        payload: { serials: [2] },
      });
      expect(diffSerial.statusCode).toBe(409);
      expect(ErrorBody.parse(diffSerial.json()).code).toBe(ErrorCode.CONFLICT);

      const diffRecipient = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': serialKey },
        payload: { serials: [1], recipientUsername: 'player2' },
      });
      expect(diffRecipient.statusCode).toBe(409);
      expect(ErrorBody.parse(diffRecipient.json()).code).toBe(ErrorCode.CONFLICT);

      // Numbered "any available" SOLD_OUT when requesting 3 with only 2 available (fresh player2 so limit=3 isn't hit first)
      const numberedSoldOut = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { quantity: 3 },
      });
      expect(numberedSoldOut.statusCode).toBe(409);
      expect(ErrorBody.parse(numberedSoldOut.json()).code).toBe(ErrorCode.SOLD_OUT);

      // Reserve order 2 for exact expiry boundary + checkout CONFLICT after payment_failed / confirmed
      const ord2 = ReserveOrderResponse.parse(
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

      // Exact endsAt boundary (now === endsAt) -> 409 NOT_LIVE
      fixedNowMs += 60_000;
      const rEnd = await app.inject({
        method: 'POST',
        url: `/api/offers/${offer.id}/reserve`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        headers: { 'idempotency-key': randomUUID() },
        payload: { serials: [3] },
      });
      expect(rEnd.statusCode).toBe(409);
      expect(ErrorBody.parse(rEnd.json()).code).toBe(ErrorCode.NOT_LIVE);

      // Confirm ord1 and verify checkout on confirmed order -> 409 CONFLICT
      const co1 = CheckoutResponse.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${ord1.orderId}/checkout`,
            cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          })
        ).json(),
      );
      const confirmBody = JSON.stringify({
        eventId: `evt_conf_${randomUUID()}`,
        type: 'payment.succeeded',
        paymentId: co1.paymentId,
        amountCents: co1.amountCents,
      });
      const whConfirm = await app.inject({
        method: 'POST',
        url: '/api/webhooks/payments',
        headers: {
          'content-type': 'application/json',
          'x-signature': signWebhookHeader(
            WEBHOOK_SECRET,
            confirmBody,
            Math.floor(Date.now() / 1000),
          ),
        },
        payload: confirmBody,
      });
      expect(whConfirm.statusCode).toBe(200);

      const coConfirmed = await app.inject({
        method: 'POST',
        url: `/api/orders/${ord1.orderId}/checkout`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
      });
      expect(coConfirmed.statusCode).toBe(409);
      expect(ErrorBody.parse(coConfirmed.json()).code).toBe(ErrorCode.CONFLICT);

      // Checkout 1ms before ord2 expires_at -> 201; at exact expires_at -> 409 EXPIRED
      const ord2ExpMs = Date.parse(ord2.expiresAt);
      fixedNowMs = ord2ExpMs - 1;
      const coBeforeExp = await app.inject({
        method: 'POST',
        url: `/api/orders/${ord2.orderId}/checkout`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
      });
      expect(coBeforeExp.statusCode).toBe(201);
      const pay2 = CheckoutResponse.parse(coBeforeExp.json());

      fixedNowMs = ord2ExpMs;
      const coAtExp = await app.inject({
        method: 'POST',
        url: `/api/orders/${ord2.orderId}/checkout`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
      });
      expect(coAtExp.statusCode).toBe(409);
      expect(ErrorBody.parse(coAtExp.json()).code).toBe(ErrorCode.EXPIRED);

      // Fail ord2's payment via webhook, then rewind clock -> checkout on payment_failed order -> 409 CONFLICT
      const failBody = JSON.stringify({
        eventId: `evt_fail_${randomUUID()}`,
        type: 'payment.failed',
        paymentId: pay2.paymentId,
        amountCents: pay2.amountCents,
      });
      const whFailRes = await app.inject({
        method: 'POST',
        url: '/api/webhooks/payments',
        headers: {
          'content-type': 'application/json',
          'x-signature': signWebhookHeader(WEBHOOK_SECRET, failBody, Math.floor(Date.now() / 1000)),
        },
        payload: failBody,
      });
      expect(whFailRes.statusCode).toBe(200);
      expect(WebhookAckResponse.parse(whFailRes.json()).result).toBe(WebhookEventResult.APPLIED);

      // Checkout invalid UUID -> 400 VALIDATION_FAILED; unknown UUID -> 404 NOT_FOUND
      const badUuidCheckout = await app.inject({
        method: 'POST',
        url: '/api/orders/not-a-uuid/checkout',
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
      });
      expect(badUuidCheckout.statusCode).toBe(400);
      expect(ErrorBody.parse(badUuidCheckout.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

      const unknownUuidCheckout = await app.inject({
        method: 'POST',
        url: `/api/orders/${randomUUID()}/checkout`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
      });
      expect(unknownUuidCheckout.statusCode).toBe(404);
      expect(ErrorBody.parse(unknownUuidCheckout.json()).code).toBe(ErrorCode.NOT_FOUND);

      fixedNowMs = ord2ExpMs - 10_000;
      const coFailed = await app.inject({
        method: 'POST',
        url: `/api/orders/${ord2.orderId}/checkout`,
        cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
      });
      expect(coFailed.statusCode).toBe(409);
      expect(ErrorBody.parse(coFailed.json()).code).toBe(ErrorCode.CONFLICT);
    } finally {
      await app.close();
    }
  });

  it('allocates 5 distinct serials and rejects 15 SOLD_OUT across 20 concurrent numbered any-available reserves', async () => {
    const clock = new ControllableClock();
    const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const offer = await createOffer(app, adminCookie, clock, {
        title: 'Concurrent Any-Available Numbered Drop',
        stockType: 'numbered',
        totalStock: 5,
        perPlayerLimit: 1,
      });

      const playersRes = await app.inject({
        method: 'POST',
        url: '/__test/players',
        headers: { 'x-test-token': TEST_TOKEN },
        payload: { count: 20, prefix: 'any_num' },
      });
      expect(playersRes.statusCode).toBe(201);
      const players = TestCreatePlayersResponse.parse(playersRes.json()).players;

      const responses = await Promise.all(
        players.map((player) =>
          app.inject({
            method: 'POST',
            url: `/api/offers/${offer.id}/reserve`,
            cookies: { [SESSION_COOKIE_NAME]: player.cookie.split('=')[1]! },
            headers: { 'idempotency-key': randomUUID() },
            payload: { quantity: 1 },
          }),
        ),
      );

      expect(responses.every((r) => r.statusCode < 500)).toBe(true);
      const wins = responses.filter((r) => r.statusCode === 201);
      const conflicts = responses.filter((r) => r.statusCode === 409);

      expect(wins).toHaveLength(5);
      expect(conflicts).toHaveLength(15);
      for (const c of conflicts) {
        expect(ErrorBody.parse(c.json()).code).toBe(ErrorCode.SOLD_OUT);
      }

      const claimedSerials = wins
        .map((w) => ReserveOrderResponse.parse(w.json()).serials)
        .flatMap((s) => s ?? []);
      expect(claimedSerials).toHaveLength(5);
      expect(new Set(claimedSerials)).toEqual(new Set([1, 2, 3, 4, 5]));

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
      expect(inv.recomputed.ordersReserved).toBe(5);
      expect(inv.recomputed.unitsReserved).toBe(5);
    } finally {
      await app.close();
    }
  });

  it('prevents deadlocks on parallel overlapping reversed-order multi-serial reserves ([1, 2] vs [2, 1])', async () => {
    const clock = new ControllableClock();
    const app = buildServer({ config: makeConfig(dbUrl), pool, clock, version: '0.1.0' });

    try {
      const adminCookie = await login(app, 'admin', 'admin1234');
      const p1Cookie = await login(app, 'player1', 'player1234');
      const p2Cookie = await login(app, 'player2', 'player1234');

      const offer = await createOffer(app, adminCookie, clock, {
        title: 'Reversed Multi-Serial Lock Order Drop',
        stockType: 'numbered',
        totalStock: 4,
        perPlayerLimit: 2,
      });

      const [r1, r2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/offers/${offer.id}/reserve`,
          cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
          headers: { 'idempotency-key': randomUUID() },
          payload: { serials: [1, 2] },
        }),
        app.inject({
          method: 'POST',
          url: `/api/offers/${offer.id}/reserve`,
          cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
          headers: { 'idempotency-key': randomUUID() },
          payload: { serials: [2, 1] },
        }),
      ]);

      expect(r1.statusCode).toBeLessThan(500);
      expect(r2.statusCode).toBeLessThan(500);

      const sorted = [r1, r2].sort((a, b) => a.statusCode - b.statusCode);
      expect(sorted.map((r) => r.statusCode)).toEqual([201, 409]);

      const winner = ReserveOrderResponse.parse(sorted[0]!.json());
      expect(winner.serials).toEqual([1, 2]);
      expect(ErrorBody.parse(sorted[1]!.json()).code).toBe(ErrorCode.SERIAL_TAKEN);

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
      expect(inv.recomputed.ordersReserved).toBe(2);
      expect(inv.recomputed.unitsReserved).toBe(2);
    } finally {
      await app.close();
    }
  });
});
