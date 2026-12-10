import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  ErrorBody,
  ErrorCode,
  OfferDetailResponse,
  OfferStockResponse,
  OfferSummaryDto,
} from '@dropvault/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE_NAME } from '../src/auth/sessions.js';
import { ControllableClock } from '../src/clock.js';
import type { AppConfig } from '../src/config.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPool } from '../src/db/pool.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer } from '../src/http/server.js';

const databaseUrl = process.env.DATABASE_URL;
const requireDb = process.env.CI === 'true' || process.env.REQUIRE_DB === 'true';

if (!databaseUrl && requireDb) {
  throw new Error('admin-offers.int.test.ts requires DATABASE_URL when CI=true or REQUIRE_DB=true');
}

function makeConfig(dbUrl: string): AppConfig {
  return {
    APP_ENV: 'local',
    PORT: 3000,
    DATABASE_URL: dbUrl,
    DB_POOL_MAX: 5,
    LOG_LEVEL: 'silent',
    PUBLIC_APP_URL: 'http://localhost:5173',
    PAYMENTS_PUBLIC_URL: 'http://localhost:4000',
    PAYMENTS_INTERNAL_URL: 'http://localhost:4000',
    WEBHOOK_SECRET: 'a'.repeat(32),
    PROVIDER_API_KEY: 'b'.repeat(32),
    TEST_CONTROLS: true,
    TEST_CONTROL_TOKEN: 'c'.repeat(32),
    RESERVATION_TTL_SECONDS: 420,
    GIFT_CLAIM_TTL_HOURS: 72,
    SESSION_TTL_HOURS: 24,
  };
}

function extractSessionCookie(setCookie: string | string[] | undefined): string {
  const cookieStr = Array.isArray(setCookie) ? setCookie[0]! : String(setCookie);
  return cookieStr.split(';')[0]!.split('=')[1]!;
}

describe.skipIf(!databaseUrl)('Admin drop creation & stock integration', () => {
  const suffix = randomUUID().replace(/-/g, '');
  const dbName = `dropvault_admin_${suffix}`;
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

    pool = createPool({ DATABASE_URL: dbUrl, DB_POOL_MAX: 5 });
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

  it('enforces 401 for anonymous and 403 for player1, and lets admin create pooled and numbered drops', async () => {
    const clock = new ControllableClock();
    // Shift clock +48h ahead of wall time so any accidental SQL now()/Date.now() in created_at is caught.
    clock.advance(48 * 3_600_000);
    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock,
      version: '0.1.0',
    });

    try {
      const gameRow = (
        await pool.query<{ id: string }>('SELECT id FROM games ORDER BY id ASC LIMIT 1')
      ).rows[0]!;
      const existingOfferRow = (
        await pool.query<{ id: string }>('SELECT id FROM offers ORDER BY id ASC LIMIT 1')
      ).rows[0]!;

      const now = clock.now();
      const opensAt = new Date(now.getTime() + 60_000).toISOString();
      const endsAt = new Date(now.getTime() + 3_600_000).toISOString();

      const validPooledPayload = {
        gameId: gameRow.id,
        title: 'Admin Pooled Drop',
        description: 'Pooled stock test',
        category: 'currency_pack',
        priceCents: 1999,
        stockType: 'pooled',
        totalStock: 50,
        perPlayerLimit: 2,
        opensAt,
        endsAt,
      };

      // Anonymous -> 401
      const anonCreate = await app.inject({
        method: 'POST',
        url: '/api/admin/offers',
        payload: validPooledPayload,
      });
      expect(anonCreate.statusCode).toBe(401);
      expect(ErrorBody.parse(anonCreate.json()).code).toBe(ErrorCode.UNAUTHORIZED);

      const anonStock = await app.inject({
        method: 'GET',
        url: `/api/admin/offers/${existingOfferRow.id}/stock`,
      });
      expect(anonStock.statusCode).toBe(401);
      expect(ErrorBody.parse(anonStock.json()).code).toBe(ErrorCode.UNAUTHORIZED);

      // Player1 -> 403
      const playerLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'player1', password: 'player1234' },
      });
      const playerCookie = extractSessionCookie(playerLogin.headers['set-cookie']);

      const playerCreate = await app.inject({
        method: 'POST',
        url: '/api/admin/offers',
        cookies: { [SESSION_COOKIE_NAME]: playerCookie },
        payload: validPooledPayload,
      });
      expect(playerCreate.statusCode).toBe(403);
      expect(ErrorBody.parse(playerCreate.json()).code).toBe(ErrorCode.FORBIDDEN);

      const playerStock = await app.inject({
        method: 'GET',
        url: `/api/admin/offers/${existingOfferRow.id}/stock`,
        cookies: { [SESSION_COOKIE_NAME]: playerCookie },
      });
      expect(playerStock.statusCode).toBe(403);
      expect(ErrorBody.parse(playerStock.json()).code).toBe(ErrorCode.FORBIDDEN);

      // Admin login
      const adminLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'admin', password: 'admin1234' },
      });
      expect(adminLogin.statusCode).toBe(200);
      const adminCookie = extractSessionCookie(adminLogin.headers['set-cookie']);

      // Create pooled drop
      const beforeCreateMs = clock.now().getTime();
      const pooledCreateRes = await app.inject({
        method: 'POST',
        url: '/api/admin/offers',
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
        payload: validPooledPayload,
      });
      const afterCreateMs = clock.now().getTime();
      expect(pooledCreateRes.statusCode).toBe(201);
      const pooledCreated = OfferSummaryDto.parse(pooledCreateRes.json());
      expect(pooledCreated.stockType).toBe('pooled');
      expect(pooledCreated.availableCount).toBe(50);

      const persistedCreatedAt = (
        await pool.query<{ created_at: Date }>('SELECT created_at FROM offers WHERE id = $1', [
          pooledCreated.id,
        ])
      ).rows[0]!.created_at.getTime();
      expect(persistedCreatedAt).toBeGreaterThanOrEqual(beforeCreateMs);
      expect(persistedCreatedAt).toBeLessThanOrEqual(afterCreateMs);

      const pooledUnitsCount = (
        await pool.query<{ cnt: number }>(
          'SELECT COUNT(*)::int AS cnt FROM units WHERE offer_id = $1',
          [pooledCreated.id],
        )
      ).rows[0]!.cnt;
      expect(pooledUnitsCount).toBe(0);

      const pooledDetailRes = await app.inject({
        method: 'GET',
        url: `/api/offers/${pooledCreated.id}`,
      });
      expect(pooledDetailRes.statusCode).toBe(200);
      expect(OfferDetailResponse.parse(pooledDetailRes.json()).units).toEqual([]);

      const pooledStockRes = await app.inject({
        method: 'GET',
        url: `/api/admin/offers/${pooledCreated.id}/stock`,
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
      });
      expect(pooledStockRes.statusCode).toBe(200);
      const pooledStock = OfferStockResponse.parse(pooledStockRes.json());
      expect(pooledStock.total).toBe(50);
      expect(pooledStock.available).toBe(50);
      expect(pooledStock.reconcile).toEqual({ ok: true, diffs: [] });

      // Create numbered drop (totalStock: 25)
      const numberedCreateRes = await app.inject({
        method: 'POST',
        url: '/api/admin/offers',
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
        payload: {
          ...validPooledPayload,
          title: 'Admin Numbered Drop',
          stockType: 'numbered',
          totalStock: 25,
        },
      });
      expect(numberedCreateRes.statusCode).toBe(201);
      const numberedCreated = OfferSummaryDto.parse(numberedCreateRes.json());
      expect(numberedCreated.stockType).toBe('numbered');
      expect(numberedCreated.totalStock).toBe(25);

      const unitRows = (
        await pool.query<{ serial: number; status: string }>(
          'SELECT serial, status FROM units WHERE offer_id = $1 ORDER BY serial ASC',
          [numberedCreated.id],
        )
      ).rows;
      expect(unitRows).toHaveLength(25);
      expect(unitRows[0]).toEqual({ serial: 1, status: 'available' });
      expect(unitRows[24]).toEqual({ serial: 25, status: 'available' });

      const numberedDetailRes = await app.inject({
        method: 'GET',
        url: `/api/offers/${numberedCreated.id}`,
      });
      expect(numberedDetailRes.statusCode).toBe(200);
      const numberedDetail = OfferDetailResponse.parse(numberedDetailRes.json());
      expect(numberedDetail.units).toHaveLength(25);
      expect(numberedDetail.units.every((u) => u.state === 'available')).toBe(true);

      // Invalid payloads -> 400 VALIDATION_FAILED without mutating offers or units
      const countsBeforeInvalid = (
        await pool.query<{ offers: number; units: number }>(
          'SELECT (SELECT COUNT(*)::int FROM offers) AS offers, (SELECT COUNT(*)::int FROM units) AS units',
        )
      ).rows[0]!;

      const invalidCases = [
        { ...validPooledPayload, endsAt: opensAt },
        { ...validPooledPayload, gameId: randomUUID() },
        { ...validPooledPayload, totalStock: 0 },
        { ...validPooledPayload, totalStock: 100_001 },
        { ...validPooledPayload, stockType: 'numbered', totalStock: 10_001 },
        { ...validPooledPayload, priceCents: 0 },
        { ...validPooledPayload, priceCents: 3_000_000_000 },
        { ...validPooledPayload, perPlayerLimit: 0 },
        { ...validPooledPayload, perPlayerLimit: 3_000_000_000 },
        { ...validPooledPayload, priceCents: 10_000_000, perPlayerLimit: 215, totalStock: 500 },
      ];
      for (const payload of invalidCases) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/admin/offers',
          cookies: { [SESSION_COOKIE_NAME]: adminCookie },
          payload,
        });
        expect(res.statusCode).toBe(400);
        expect(ErrorBody.parse(res.json()).code).toBe(ErrorCode.VALIDATION_FAILED);
      }

      const countsAfterInvalid = (
        await pool.query<{ offers: number; units: number }>(
          'SELECT (SELECT COUNT(*)::int FROM offers) AS offers, (SELECT COUNT(*)::int FROM units) AS units',
        )
      ).rows[0]!;
      expect(countsAfterInvalid).toEqual(countsBeforeInvalid);

      // Admin stock endpoint error cases: 400 invalid UUID, 404 unknown UUID
      const badStockId = await app.inject({
        method: 'GET',
        url: '/api/admin/offers/not-a-uuid/stock',
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
      });
      expect(badStockId.statusCode).toBe(400);
      expect(ErrorBody.parse(badStockId.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

      const missingStockId = await app.inject({
        method: 'GET',
        url: `/api/admin/offers/${randomUUID()}/stock`,
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
      });
      expect(missingStockId.statusCode).toBe(404);
      expect(ErrorBody.parse(missingStockId.json()).code).toBe(ErrorCode.NOT_FOUND);

      // Clock-driven dropState transitions on /stock: upcoming -> live -> ended
      expect(pooledStock.dropState).toBe('upcoming');
      clock.advance(120_000); // +2 min (past opensAt)
      const liveStockRes = await app.inject({
        method: 'GET',
        url: `/api/admin/offers/${pooledCreated.id}/stock`,
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
      });
      expect(liveStockRes.statusCode).toBe(200);
      expect(OfferStockResponse.parse(liveStockRes.json()).dropState).toBe('live');

      clock.advance(3_600_000); // +60 min (past endsAt)
      const endedStockRes = await app.inject({
        method: 'GET',
        url: `/api/admin/offers/${pooledCreated.id}/stock`,
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
      });
      expect(endedStockRes.statusCode).toBe(200);
      expect(OfferStockResponse.parse(endedStockRes.json()).dropState).toBe('ended');

      // Advance Clock past SESSION_TTL_HOURS -> expired admin session rejected with 401 UNAUTHORIZED
      clock.advance(24 * 3_600_000);
      const expiredAdminCreate = await app.inject({
        method: 'POST',
        url: '/api/admin/offers',
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
        payload: validPooledPayload,
      });
      expect(expiredAdminCreate.statusCode).toBe(401);
      expect(ErrorBody.parse(expiredAdminCreate.json()).code).toBe(ErrorCode.UNAUTHORIZED);

      const expiredAdminStock = await app.inject({
        method: 'GET',
        url: `/api/admin/offers/${pooledCreated.id}/stock`,
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
      });
      expect(expiredAdminStock.statusCode).toBe(401);
      expect(ErrorBody.parse(expiredAdminStock.json()).code).toBe(ErrorCode.UNAUTHORIZED);
    } finally {
      await app.close();
    }
  });

  it('serves GET /api/admin/offers/:id/stock from a single MVCC snapshot under concurrent stock mutation', async () => {
    const clock = new ControllableClock();
    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock,
      version: '0.1.0',
    });

    try {
      const gameRow = (
        await pool.query<{ id: string }>('SELECT id FROM games ORDER BY id ASC LIMIT 1')
      ).rows[0]!;
      const playerRow = (
        await pool.query<{ id: string }>("SELECT id FROM users WHERE username = 'player1'")
      ).rows[0]!;

      const adminLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'admin', password: 'admin1234' },
      });
      expect(adminLogin.statusCode).toBe(200);
      const adminCookie = extractSessionCookie(adminLogin.headers['set-cookie']);

      const now = clock.now();
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/admin/offers',
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
        payload: {
          gameId: gameRow.id,
          title: 'Snapshot Consistency Drop',
          description: 'Single MVCC snapshot test',
          category: 'bundle',
          priceCents: 999,
          stockType: 'pooled',
          totalStock: 1,
          perPlayerLimit: 2,
          opensAt: new Date(now.getTime() - 60_000).toISOString(),
          endsAt: new Date(now.getTime() + 3_600_000).toISOString(),
        },
      });
      expect(createRes.statusCode).toBe(201);
      const offer = OfferSummaryDto.parse(createRes.json());

      const origConnect = pool.connect.bind(pool) as (
        cb?: (err: Error | undefined, client: pg.PoolClient, release: () => void) => void,
      ) => Promise<pg.PoolClient> | void;
      let concurrentMutationRan = false;
      let snapshotTxCount = 0;

      const connectSpy = vi.spyOn(pool, 'connect').mockImplementation(((
        cb?: (err: Error | undefined, client: pg.PoolClient, release: () => void) => void,
      ) => {
        if (typeof cb === 'function') {
          return origConnect(cb);
        }
        return (origConnect() as Promise<pg.PoolClient>).then((client) => {
          const origClientQuery = client.query.bind(client) as (...args: unknown[]) => unknown;
          const origRelease = client.release.bind(client) as (err?: Error | boolean) => void;
          let isSnapshotTx = false;

          client.release = ((err?: Error | boolean) => {
            client.query = origClientQuery as pg.PoolClient['query'];
            client.release = origRelease as pg.PoolClient['release'];
            origRelease(err);
          }) as pg.PoolClient['release'];

          client.query = ((...args: unknown[]) => {
            // pg-pool's pool.query() passes a callback to client.query; forward directly.
            if (typeof args[args.length - 1] === 'function') {
              return origClientQuery(...args);
            }
            const sql = typeof args[0] === 'string' ? args[0] : '';
            if (sql.includes('REPEATABLE READ READ ONLY')) {
              isSnapshotTx = true;
              snapshotTxCount += 1;
            }
            const promise = origClientQuery(...args) as Promise<pg.QueryResult>;
            if (isSnapshotTx && !concurrentMutationRan && sql.includes('FROM offers')) {
              return promise.then(async (result) => {
                concurrentMutationRan = true;
                // Commit a concurrent reservation on a second connection mid-snapshot (after offers SELECT,
                // before orders/usage SELECTs) to prove REPEATABLE READ keeps counters, dropState, and reconcile aligned.
                const writer = (await origConnect()) as pg.PoolClient;
                try {
                  await writer.query('BEGIN');
                  const upd = await writer.query(
                    `UPDATE offers
                     SET available_count = available_count - 1,
                         reserved_count = reserved_count + 1
                     WHERE id = $1 AND available_count >= 1`,
                    [offer.id],
                  );
                  expect(upd.rowCount).toBe(1);
                  await writer.query(
                    `INSERT INTO orders (
                       id, offer_id, buyer_id, recipient_id, quantity, amount_cents,
                       status, expires_at, created_at, idempotency_key
                     )
                     VALUES ($1, $2, $3, $3, 1, 999, 'reserved', $4, $5, $6)`,
                    [
                      randomUUID(),
                      offer.id,
                      playerRow.id,
                      new Date(now.getTime() + 420_000),
                      now,
                      randomUUID(),
                    ],
                  );
                  await writer.query(
                    `INSERT INTO player_offer_usage (offer_id, player_id, held, purchased)
                     VALUES ($1, $2, 1, 0)
                     ON CONFLICT (offer_id, player_id)
                     DO UPDATE SET held = player_offer_usage.held + 1`,
                    [offer.id, playerRow.id],
                  );
                  await writer.query('COMMIT');
                } catch (err) {
                  await writer.query('ROLLBACK').catch(() => {});
                  throw err;
                } finally {
                  writer.release();
                }
                return result;
              });
            }
            return promise;
          }) as pg.PoolClient['query'];
          return client;
        });
      }) as typeof pool.connect);
      const querySpy = vi.spyOn(pool, 'query');

      try {
        const stockRes = await app.inject({
          method: 'GET',
          url: `/api/admin/offers/${offer.id}/stock`,
          cookies: { [SESSION_COOKIE_NAME]: adminCookie },
        });
        expect(stockRes.statusCode).toBe(200);
        expect(concurrentMutationRan).toBe(true);
        expect(snapshotTxCount).toBe(1);
        // 1 pool.connect via resolveSession(pool.query) + 1 pool.connect for computeOfferStockSnapshot
        expect(connectSpy).toHaveBeenCalledTimes(2);

        const offerQueriesOutsideTx = querySpy.mock.calls.filter(
          ([sql]) => typeof sql === 'string' && sql.includes('FROM offers'),
        );
        expect(offerQueriesOutsideTx).toEqual([]);

        const firstPoll = OfferStockResponse.parse(stockRes.json());
        expect(firstPoll.total).toBe(1);
        expect(firstPoll.available).toBe(1);
        expect(firstPoll.reserved).toBe(0);
        expect(firstPoll.sold).toBe(0);
        expect(firstPoll.dropState).toBe('live');
        expect(firstPoll.reconcile).toEqual({ ok: true, diffs: [] });
      } finally {
        connectSpy.mockRestore();
        querySpy.mockRestore();
      }

      // Subsequent poll sees the committed reservation consistently.
      const nextPollRes = await app.inject({
        method: 'GET',
        url: `/api/admin/offers/${offer.id}/stock`,
        cookies: { [SESSION_COOKIE_NAME]: adminCookie },
      });
      expect(nextPollRes.statusCode).toBe(200);
      const nextPoll = OfferStockResponse.parse(nextPollRes.json());
      expect(nextPoll.available).toBe(0);
      expect(nextPoll.reserved).toBe(1);
      expect(nextPoll.sold).toBe(0);
      expect(nextPoll.dropState).toBe('sold_out');
      expect(nextPoll.reconcile).toEqual({ ok: true, diffs: [] });
    } finally {
      await app.close();
    }
  });
});
