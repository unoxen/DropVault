import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  CatalogResponse,
  ErrorBody,
  ErrorCode,
  GamesResponse,
  OfferDetailResponse,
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
import { deriveDropState } from '../src/routes/catalog.js';

const databaseUrl = process.env.DATABASE_URL;
const requireDb = process.env.CI === 'true' || process.env.REQUIRE_DB === 'true';

if (!databaseUrl && requireDb) {
  throw new Error('catalog.int.test.ts requires DATABASE_URL when CI=true or REQUIRE_DB=true');
}

class FixedControllableClock implements Clock {
  private _offsetMs = 0;

  constructor(private readonly baseTime: Date) {}

  now(): Date {
    return new Date(this.baseTime.getTime() + this._offsetMs);
  }

  offsetMs(): number {
    return this._offsetMs;
  }

  advance(ms: number): void {
    this._offsetMs += ms;
  }

  reset(): void {
    this._offsetMs = 0;
  }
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

describe.skipIf(!databaseUrl)('Catalog & games integration', () => {
  const suffix = randomUUID().replace(/-/g, '');
  const dbName = `dropvault_catalog_${suffix}`;
  const migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations');
  const baseNow = new Date('2026-06-01T12:00:00.000Z');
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
    await seedDatabase(pool, new FixedControllableClock(baseNow));
  });

  afterAll(async () => {
    await pool?.end().catch(() => {});
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
      await adminPool.end().catch(() => {});
    }
  });

  it('returns 3 games and 4 categories with public max-age=300 cache header and skips session lookup', async () => {
    const executedSql: string[] = [];
    const spyPool = new Proxy(pool, {
      get(target, prop, receiver) {
        if (prop === 'query') {
          return (...args: unknown[]) => {
            const first = args[0];
            const text =
              typeof first === 'string' ? first : ((first as { text?: string }).text ?? '');
            executedSql.push(text);
            return (target.query as (...a: unknown[]) => unknown)(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const app = buildServer({
      config: makeConfig(dbUrl),
      pool: spyPool,
      clock: new FixedControllableClock(baseNow),
      version: '0.1.0',
    });

    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/games',
        cookies: { [SESSION_COOKIE_NAME]: 'some-session-cookie' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=300');

      const parsed = GamesResponse.parse(res.json());
      expect(parsed.games).toHaveLength(3);
      expect(parsed.categories).toHaveLength(4);
      expect(executedSql).toHaveLength(1);
      expect(executedSql[0]).toMatch(/FROM games/i);
      expect(executedSql.some((sql) => /\bsessions\b/i.test(sql))).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('lists all 150 seeded offers and supports multi-select, range, search, combined filters, and Clock state flips', async () => {
    const clock = new FixedControllableClock(baseNow);
    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock,
      version: '0.1.0',
    });

    try {
      // Unfiltered
      const allRes = await app.inject({ method: 'GET', url: '/api/offers' });
      expect(allRes.statusCode).toBe(200);
      expect(allRes.headers['cache-control']).toBe('no-store');
      const allBody = CatalogResponse.parse(allRes.json());
      expect(allBody.total).toBe(150);
      expect(allBody.items).toHaveLength(24);
      expect(allBody.serverTime).toBe(baseNow.toISOString());

      // Multi-select game: comma-separated vs repeated
      const commaGameRes = await app.inject({
        method: 'GET',
        url: '/api/offers?game=aether-rift,iron-horizon&pageSize=100',
      });
      expect(commaGameRes.statusCode).toBe(200);
      const commaGameBody = CatalogResponse.parse(commaGameRes.json());
      expect(commaGameBody.total).toBe(100);
      expect(
        commaGameBody.items.every(
          (i) => i.gameSlug === 'aether-rift' || i.gameSlug === 'iron-horizon',
        ),
      ).toBe(true);

      const repeatedGameRes = await app.inject({
        method: 'GET',
        url: '/api/offers?game=aether-rift&game=iron-horizon',
      });
      expect(repeatedGameRes.statusCode).toBe(200);
      expect(CatalogResponse.parse(repeatedGameRes.json()).total).toBe(100);

      // Category + price range + sort
      const skinRes = await app.inject({
        method: 'GET',
        url: '/api/offers?category=skin&minPriceCents=1000&maxPriceCents=5000&sort=price_desc&pageSize=100',
      });
      expect(skinRes.statusCode).toBe(200);
      const skinBody = CatalogResponse.parse(skinRes.json());
      expect(skinBody.total).toBeGreaterThan(0);
      for (let i = 0; i < skinBody.items.length; i++) {
        const item = skinBody.items[i]!;
        expect(item.category).toBe('skin');
        expect(item.priceCents).toBeGreaterThanOrEqual(1000);
        expect(item.priceCents).toBeLessThanOrEqual(5000);
        if (i > 0) {
          expect(item.priceCents).toBeLessThanOrEqual(skinBody.items[i - 1]!.priceCents);
        }
      }

      // State filters
      const upcomingRes = await app.inject({
        method: 'GET',
        url: '/api/offers?state=upcoming&pageSize=100',
      });
      const upcomingBody = CatalogResponse.parse(upcomingRes.json());
      expect(upcomingBody.total).toBeGreaterThan(0);
      expect(upcomingBody.items.every((i) => i.dropState === 'upcoming')).toBe(true);

      const liveSoldOutRes = await app.inject({
        method: 'GET',
        url: '/api/offers?state=live,sold_out&pageSize=100',
      });
      const liveSoldOutBody = CatalogResponse.parse(liveSoldOutRes.json());
      expect(liveSoldOutBody.total).toBeGreaterThan(0);
      expect(
        liveSoldOutBody.items.every((i) => i.dropState === 'live' || i.dropState === 'sold_out'),
      ).toBe(true);
      expect(liveSoldOutBody.items.some((i) => i.dropState === 'live')).toBe(true);
      expect(liveSoldOutBody.items.some((i) => i.dropState === 'sold_out')).toBe(true);

      const endedRes = await app.inject({
        method: 'GET',
        url: '/api/offers?state=ended&pageSize=100',
      });
      const endedBody = CatalogResponse.parse(endedRes.json());
      expect(endedBody.total).toBeGreaterThan(0);
      expect(endedBody.items.every((i) => i.dropState === 'ended')).toBe(true);

      // opensFrom / opensTo narrowing to +5m and +15m featured drops
      const opensFrom = new Date(baseNow.getTime() + 4 * 60_000).toISOString();
      const opensTo = new Date(baseNow.getTime() + 16 * 60_000).toISOString();
      const windowRes = await app.inject({
        method: 'GET',
        url: `/api/offers?opensFrom=${encodeURIComponent(opensFrom)}&opensTo=${encodeURIComponent(opensTo)}&sort=opens_at_asc`,
      });
      const windowBody = CatalogResponse.parse(windowRes.json());
      expect(windowBody.total).toBe(2);
      expect(windowBody.items.every((i) => i.dropState === 'upcoming')).toBe(true);
      const fiveMinDrop = windowBody.items[0]!;

      // Combined filter
      const combinedRes = await app.inject({
        method: 'GET',
        url: `/api/offers?game=${fiveMinDrop.gameSlug}&category=${fiveMinDrop.category}&state=upcoming&minPriceCents=${fiveMinDrop.priceCents}&opensFrom=${encodeURIComponent(opensFrom)}&opensTo=${encodeURIComponent(opensTo)}`,
      });
      const combinedBody = CatalogResponse.parse(combinedRes.json());
      expect(combinedBody.total).toBe(1);
      expect(combinedBody.items[0]!.id).toBe(fiveMinDrop.id);

      // Search q matching title, description, gameName, whitespace-only, >100 chars, and escaped %, _, \
      const qMatchRes = await app.inject({
        method: 'GET',
        url: `/api/offers?q=${encodeURIComponent(fiveMinDrop.title.slice(0, 12))}`,
      });
      const qMatchBody = CatalogResponse.parse(qMatchRes.json());
      expect(qMatchBody.items.some((i) => i.id === fiveMinDrop.id)).toBe(true);

      const qGameNameRes = await app.inject({
        method: 'GET',
        url: `/api/offers?q=${encodeURIComponent('Aether Rift')}&pageSize=100`,
      });
      const qGameNameBody = CatalogResponse.parse(qGameNameRes.json());
      expect(qGameNameBody.total).toBeGreaterThanOrEqual(50);
      expect(qGameNameBody.items.every((i) => i.gameName === 'Aether Rift')).toBe(true);

      const qDescRes = await app.inject({
        method: 'GET',
        url: `/api/offers?q=${encodeURIComponent('Limited vault allocation')}`,
      });
      expect(CatalogResponse.parse(qDescRes.json()).total).toBeGreaterThan(0);

      const qWhitespaceRes = await app.inject({
        method: 'GET',
        url: '/api/offers?q=%20%20%20',
      });
      expect(qWhitespaceRes.statusCode).toBe(200);
      expect(CatalogResponse.parse(qWhitespaceRes.json()).total).toBe(150);

      const qTooLongRes = await app.inject({
        method: 'GET',
        url: `/api/offers?q=${'a'.repeat(101)}`,
      });
      expect(qTooLongRes.statusCode).toBe(400);
      expect(ErrorBody.parse(qTooLongRes.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

      const qWildcardRes = await app.inject({
        method: 'GET',
        url: '/api/offers?q=%25_%25',
      });
      expect(qWildcardRes.statusCode).toBe(200);
      expect(CatalogResponse.parse(qWildcardRes.json()).total).toBe(0);

      // Literal %, _, \ match only the offer containing those exact characters
      const specialOfferId = randomUUID();
      const gameId = (
        await pool.query<{ id: string }>('SELECT id FROM games ORDER BY id ASC LIMIT 1')
      ).rows[0]!.id;
      try {
        await pool.query(
          `INSERT INTO offers (
             id, game_id, title, description, category, price_cents, stock_type,
             total_stock, available_count, reserved_count, sold_count,
             per_player_limit, opens_at, ends_at, created_at
           )
           VALUES ($1, $2, $3, 'Special char test', 'skin', 500, 'pooled', 10, 10, 0, 0, 1, $4, $5, $4)`,
          [
            specialOfferId,
            gameId,
            '50%_Off\\Vault',
            baseNow,
            new Date(baseNow.getTime() + 3_600_000),
          ],
        );
        const literalMatchRes = await app.inject({
          method: 'GET',
          url: `/api/offers?q=${encodeURIComponent('50%_Off\\Vault')}`,
        });
        const literalMatchBody = CatalogResponse.parse(literalMatchRes.json());
        expect(literalMatchBody.total).toBe(1);
        expect(literalMatchBody.items[0]!.id).toBe(specialOfferId);
      } finally {
        await pool.query('DELETE FROM offers WHERE id = $1', [specialOfferId]);
      }

      // Invalid filter ranges, enums, and pagination bounds
      for (const badUrl of [
        '/api/offers?minPriceCents=5000&maxPriceCents=1000',
        `/api/offers?opensFrom=${encodeURIComponent(opensTo)}&opensTo=${encodeURIComponent(opensFrom)}`,
        '/api/offers?page=0',
        '/api/offers?page=10000000000000000',
        '/api/offers?pageSize=101',
        '/api/offers?category=bogus',
        '/api/offers?state=bogus',
        '/api/offers?sort=bogus',
        '/api/offers?minPriceCents=-1',
        '/api/offers?minPriceCents=3000000000',
        '/api/offers?maxPriceCents=3000000000',
      ]) {
        const badRes = await app.inject({ method: 'GET', url: badUrl });
        expect(badRes.statusCode).toBe(400);
        expect(ErrorBody.parse(badRes.json()).code).toBe(ErrorCode.VALIDATION_FAILED);
      }

      // Additional sort modes (opens_at_desc, price_asc) and pagination page=2 disjointness
      const opensDescRes = await app.inject({
        method: 'GET',
        url: '/api/offers?sort=opens_at_desc&pageSize=10',
      });
      expect(opensDescRes.statusCode).toBe(200);
      const opensDescBody = CatalogResponse.parse(opensDescRes.json());
      for (let i = 1; i < opensDescBody.items.length; i++) {
        expect(Date.parse(opensDescBody.items[i]!.opensAt)).toBeLessThanOrEqual(
          Date.parse(opensDescBody.items[i - 1]!.opensAt),
        );
      }

      const priceAscPage1 = CatalogResponse.parse(
        (
          await app.inject({ method: 'GET', url: '/api/offers?sort=price_asc&page=1&pageSize=5' })
        ).json(),
      );
      const priceAscPage2 = CatalogResponse.parse(
        (
          await app.inject({ method: 'GET', url: '/api/offers?sort=price_asc&page=2&pageSize=5' })
        ).json(),
      );
      for (let i = 1; i < priceAscPage1.items.length; i++) {
        expect(priceAscPage1.items[i]!.priceCents).toBeGreaterThanOrEqual(
          priceAscPage1.items[i - 1]!.priceCents,
        );
      }
      const page1Ids = new Set(priceAscPage1.items.map((i) => i.id));
      expect(priceAscPage2.items.every((i) => !page1Ids.has(i.id))).toBe(true);

      // Advance Clock by +6 minutes: +5m drop flips from upcoming to live in both detail and list filters
      clock.advance(6 * 60_000);
      const afterAdvanceRes = await app.inject({
        method: 'GET',
        url: `/api/offers/${fiveMinDrop.id}`,
      });
      expect(afterAdvanceRes.statusCode).toBe(200);
      const afterAdvanceBody = OfferDetailResponse.parse(afterAdvanceRes.json());
      expect(afterAdvanceBody.offer.dropState).toBe('live');

      const liveListAfterAdvance = CatalogResponse.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/offers?state=live&opensFrom=${encodeURIComponent(opensFrom)}&opensTo=${encodeURIComponent(opensTo)}`,
          })
        ).json(),
      );
      expect(liveListAfterAdvance.items.map((i) => i.id)).toEqual([fiveMinDrop.id]);

      const upcomingListAfterAdvance = CatalogResponse.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/offers?state=upcoming&opensFrom=${encodeURIComponent(opensFrom)}&opensTo=${encodeURIComponent(opensTo)}`,
          })
        ).json(),
      );
      expect(upcomingListAfterAdvance.items.some((i) => i.id === fiveMinDrop.id)).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('matches deriveDropState and SQL CASE exactly at opensAt, endsAt, and sold-out ended boundaries', async () => {
    const boundaryOpensAt = new Date('2026-08-01T10:00:00.000Z');
    const boundaryEndsAt = new Date('2026-08-01T11:00:00.000Z');
    const boundaryOfferId = randomUUID();
    const gameId = (
      await pool.query<{ id: string }>('SELECT id FROM games ORDER BY id ASC LIMIT 1')
    ).rows[0]!.id;

    let currentNow = new Date(boundaryOpensAt.getTime() - 1);
    const clock: Clock = {
      now: () => new Date(currentNow.getTime()),
      offsetMs: () => 0,
    };

    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock,
      version: '0.1.0',
    });

    try {
      await pool.query(
        `INSERT INTO offers (
           id, game_id, title, description, category, price_cents, stock_type,
           total_stock, available_count, reserved_count, sold_count,
           per_player_limit, opens_at, ends_at, created_at
         )
         VALUES ($1, $2, 'Boundary Probe Offer', '', 'skin', 1000, 'pooled', 1, 1, 0, 0, 1, $3, $4, $3)`,
        [boundaryOfferId, gameId, boundaryOpensAt, boundaryEndsAt],
      );

      const checkState = async (
        expected: 'upcoming' | 'live' | 'sold_out' | 'ended',
        availableCount: number,
      ) => {
        expect(
          deriveDropState(
            { opensAt: boundaryOpensAt, endsAt: boundaryEndsAt, availableCount },
            currentNow,
          ),
        ).toBe(expected);

        const listRes = await app.inject({
          method: 'GET',
          url: `/api/offers?q=${encodeURIComponent('Boundary Probe Offer')}&state=${expected}`,
        });
        const listBody = CatalogResponse.parse(listRes.json());
        expect(listBody.items.map((i) => i.id)).toEqual([boundaryOfferId]);
        expect(listBody.items[0]!.dropState).toBe(expected);
      };

      // 1ms before opensAt -> upcoming
      await checkState('upcoming', 1);

      // Exact opensAt -> live
      currentNow = new Date(boundaryOpensAt.getTime());
      await checkState('live', 1);

      // Sold out while within window -> sold_out
      await pool.query('UPDATE offers SET available_count = 0, sold_count = 1 WHERE id = $1', [
        boundaryOfferId,
      ]);
      await checkState('sold_out', 0);

      // Exact endsAt with available_count = 0 -> ended (ended takes precedence over sold_out)
      currentNow = new Date(boundaryEndsAt.getTime());
      await checkState('ended', 0);
    } finally {
      await pool.query('DELETE FROM offers WHERE id = $1', [boundaryOfferId]);
      await app.close();
    }
  });

  it('projects viewer-safe numbered unit states, myUsage, and validates offer detail params', async () => {
    const clock = new ControllableClock();
    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock,
      version: '0.1.0',
    });

    try {
      // Find a pooled offer and a numbered offer with available units (deterministic order)
      const pooledRow = (
        await pool.query<{ id: string }>(
          "SELECT id FROM offers WHERE stock_type = 'pooled' ORDER BY id ASC LIMIT 1",
        )
      ).rows[0]!;
      const numberedRow = (
        await pool.query<{ id: string }>(
          "SELECT id FROM offers WHERE stock_type = 'numbered' AND available_count >= 2 AND per_player_limit >= 3 ORDER BY id ASC LIMIT 1",
        )
      ).rows[0]!;

      // Pooled offer has units: []
      const pooledRes = await app.inject({ method: 'GET', url: `/api/offers/${pooledRow.id}` });
      expect(pooledRes.statusCode).toBe(200);
      const pooledBody = OfferDetailResponse.parse(pooledRes.json());
      expect(pooledBody.units).toEqual([]);
      expect(pooledBody.myUsage).toBeNull();

      // Login as player1 and player2
      const p1Login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'player1', password: 'player1234' },
      });
      const p1Cookie = extractSessionCookie(p1Login.headers['set-cookie']);
      const p1Id = p1Login.json().user.id as string;

      const p2Login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'player2', password: 'player1234' },
      });
      const p2Cookie = extractSessionCookie(p2Login.headers['set-cookie']);

      // Reserve serial #1 and sell serial #2 for player1 directly in DB, then clean up in finally
      const reservedOrderId = randomUUID();
      const soldOrderId = randomUUID();
      const receiptId = `rcpt_${randomUUID().replace(/-/g, '')}`;
      const now = clock.now();

      try {
        await pool.query(
          `INSERT INTO orders (
             id, offer_id, buyer_id, recipient_id, quantity, serials,
             amount_cents, status, expires_at, created_at, idempotency_key
           )
           VALUES ($1, $2, $3, $3, 1, ARRAY[1], 1000, 'reserved', $4, $5, $6)`,
          [
            reservedOrderId,
            numberedRow.id,
            p1Id,
            new Date(now.getTime() + 420_000),
            now,
            randomUUID(),
          ],
        );
        await pool.query(
          `INSERT INTO orders (
             id, offer_id, buyer_id, recipient_id, quantity, serials,
             amount_cents, status, expires_at, created_at, confirmed_at, idempotency_key, receipt_id
           )
           VALUES ($1, $2, $3, $3, 1, ARRAY[2], 1000, 'confirmed', $4, $5, $5, $6, $7)`,
          [
            soldOrderId,
            numberedRow.id,
            p1Id,
            new Date(now.getTime() + 420_000),
            now,
            randomUUID(),
            receiptId,
          ],
        );
        await pool.query(
          `UPDATE units SET status = 'reserved', order_id = $1
           WHERE offer_id = $2 AND serial = 1`,
          [reservedOrderId, numberedRow.id],
        );
        await pool.query(
          `UPDATE units SET status = 'sold', order_id = $1
           WHERE offer_id = $2 AND serial = 2`,
          [soldOrderId, numberedRow.id],
        );
        await pool.query(
          `INSERT INTO player_offer_usage (offer_id, player_id, held, purchased)
           VALUES ($1, $2, 1, 1)
           ON CONFLICT (offer_id, player_id) DO UPDATE
           SET held = player_offer_usage.held + 1,
               purchased = player_offer_usage.purchased + 1`,
          [numberedRow.id, p1Id],
        );

        // Player1 sees serial #1 as reserved_by_me, #2 as sold, and accurate myUsage + remainingLimit
        const p1DetailRes = await app.inject({
          method: 'GET',
          url: `/api/offers/${numberedRow.id}`,
          cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        });
        expect(p1DetailRes.statusCode).toBe(200);
        const p1Detail = OfferDetailResponse.parse(p1DetailRes.json());
        expect(p1Detail.units[0]).toEqual({ serial: 1, state: 'reserved_by_me' });
        expect(p1Detail.units[1]).toEqual({ serial: 2, state: 'sold' });
        expect(p1Detail.myUsage).toEqual({
          held: 1,
          purchased: 1,
          remainingLimit: p1Detail.offer.perPlayerLimit - 2,
        });
        expect(p1Detail.myUsage!.remainingLimit).toBeGreaterThan(0);
        expect(p1DetailRes.body).not.toContain(reservedOrderId);
        expect(p1DetailRes.body).not.toContain(soldOrderId);
        expect(p1DetailRes.body).not.toContain(receiptId);
        expect(p1DetailRes.body).not.toContain('buyerId');
        expect(p1DetailRes.body).not.toContain('orderId');

        // Verify remainingLimit clamps at 0 when held + purchased exceeds perPlayerLimit
        await pool.query(
          `UPDATE player_offer_usage SET held = $3, purchased = 1
           WHERE offer_id = $1 AND player_id = $2`,
          [numberedRow.id, p1Id, p1Detail.offer.perPlayerLimit],
        );
        const p1ClampedRes = await app.inject({
          method: 'GET',
          url: `/api/offers/${numberedRow.id}`,
          cookies: { [SESSION_COOKIE_NAME]: p1Cookie },
        });
        expect(OfferDetailResponse.parse(p1ClampedRes.json()).myUsage).toEqual({
          held: p1Detail.offer.perPlayerLimit,
          purchased: 1,
          remainingLimit: 0,
        });

        // Player2 sees serial #1 as reserved_by_others, #2 as sold, and zero usage with full limit
        const p2DetailRes = await app.inject({
          method: 'GET',
          url: `/api/offers/${numberedRow.id}`,
          cookies: { [SESSION_COOKIE_NAME]: p2Cookie },
        });
        expect(p2DetailRes.statusCode).toBe(200);
        const p2Detail = OfferDetailResponse.parse(p2DetailRes.json());
        expect(p2Detail.units[0]).toEqual({ serial: 1, state: 'reserved_by_others' });
        expect(p2Detail.units[1]).toEqual({ serial: 2, state: 'sold' });
        expect(p2Detail.myUsage).toEqual({
          held: 0,
          purchased: 0,
          remainingLimit: p2Detail.offer.perPlayerLimit,
        });
        expect(p2DetailRes.body).not.toContain(reservedOrderId);
        expect(p2DetailRes.body).not.toContain(soldOrderId);
        expect(p2DetailRes.body).not.toContain(p1Id);

        // Anonymous sees serial #1 as reserved_by_others, #2 as sold, and myUsage: null
        const anonDetailRes = await app.inject({
          method: 'GET',
          url: `/api/offers/${numberedRow.id}`,
        });
        expect(anonDetailRes.statusCode).toBe(200);
        const anonDetail = OfferDetailResponse.parse(anonDetailRes.json());
        expect(anonDetail.units[0]).toEqual({ serial: 1, state: 'reserved_by_others' });
        expect(anonDetail.units[1]).toEqual({ serial: 2, state: 'sold' });
        expect(anonDetail.myUsage).toBeNull();
      } finally {
        await pool.query(
          `UPDATE units SET status = 'available', order_id = NULL
           WHERE offer_id = $1 AND serial IN (1, 2)`,
          [numberedRow.id],
        );
        await pool.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [
          [reservedOrderId, soldOrderId],
        ]);
        await pool.query('DELETE FROM player_offer_usage WHERE offer_id = $1 AND player_id = $2', [
          numberedRow.id,
          p1Id,
        ]);
      }

      // Invalid UUID and unknown UUID
      const badUuid = await app.inject({ method: 'GET', url: '/api/offers/not-a-uuid' });
      expect(badUuid.statusCode).toBe(400);
      expect(ErrorBody.parse(badUuid.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

      const missingUuid = await app.inject({
        method: 'GET',
        url: `/api/offers/${randomUUID()}`,
      });
      expect(missingUuid.statusCode).toBe(404);
      expect(ErrorBody.parse(missingUuid.json()).code).toBe(ErrorCode.NOT_FOUND);
    } finally {
      await app.close();
    }
  });
});
