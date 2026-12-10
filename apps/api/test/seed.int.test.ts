import { randomUUID } from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyPassword } from '../src/auth/password.js';
import type { Clock } from '../src/clock.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPool } from '../src/db/pool.js';
import { seedDatabase } from '../src/db/seed.js';

const databaseUrl = process.env.DATABASE_URL;
const requireDb = process.env.CI === 'true' || process.env.REQUIRE_DB === 'true';

if (!databaseUrl) {
  if (requireDb) {
    throw new Error('seed.int.test.ts requires DATABASE_URL when CI=true or REQUIRE_DB=true');
  }
  console.warn('Skipping seed.int.test.ts: DATABASE_URL is unset');
}

class FakeClock implements Clock {
  constructor(private current: Date) {}

  now(): Date {
    return new Date(this.current.getTime());
  }

  offsetMs(): number {
    return 0;
  }
}

describe.skipIf(!databaseUrl)('seedDatabase integration', () => {
  const suffix = randomUUID().replace(/-/g, '');
  const mainDbName = `dropvault_seed_main_${suffix}`;
  const resetDbName = `dropvault_seed_reset_${suffix}`;
  const concurrentDbName = `dropvault_seed_conc_${suffix}`;
  let adminPool: pg.Pool;
  let mainPool: pg.Pool;
  let resetPool: pg.Pool;
  let concurrentPool: pg.Pool;

  const baseNow = new Date('2026-06-01T12:00:00.000Z');
  const fakeClock = new FakeClock(baseNow);
  const migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations');

  function makeDbUrl(dbName: string): string {
    const url = new URL(databaseUrl!);
    url.pathname = `/${dbName}`;
    return url.toString();
  }

  beforeAll(async () => {
    adminPool = new pg.Pool({ connectionString: databaseUrl });
    await adminPool.query(`CREATE DATABASE "${mainDbName}"`);
    await adminPool.query(`CREATE DATABASE "${resetDbName}"`);
    await adminPool.query(`CREATE DATABASE "${concurrentDbName}"`);

    // Use createPool so production lock/statement/idle-in-tx timeouts are exercised during seed.
    mainPool = createPool({ DATABASE_URL: makeDbUrl(mainDbName), DB_POOL_MAX: 5 });
    resetPool = createPool({ DATABASE_URL: makeDbUrl(resetDbName), DB_POOL_MAX: 5 });
    concurrentPool = createPool({ DATABASE_URL: makeDbUrl(concurrentDbName), DB_POOL_MAX: 10 });

    await runMigrations(mainPool, migrationsDir);
    await runMigrations(resetPool, migrationsDir);
    await runMigrations(concurrentPool, migrationsDir);
  });

  afterAll(async () => {
    await mainPool?.end().catch(() => {});
    await resetPool?.end().catch(() => {});
    await concurrentPool?.end().catch(() => {});
    if (adminPool) {
      for (const dbName of [mainDbName, resetDbName, concurrentDbName]) {
        await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
      }
      await adminPool.end().catch(() => {});
    }
  });

  async function assertAllInvariants(pool: pg.Pool, now: Date): Promise<void> {
    // 1. Users and passwords (all 6 seeded accounts + wrong-password rejection)
    const usersRes = await pool.query<{ username: string; role: string; password_hash: string }>(
      'SELECT username, role::text, password_hash FROM users ORDER BY username',
    );
    expect(usersRes.rows).toHaveLength(6);
    expect(usersRes.rows.filter((u) => u.role === 'admin')).toHaveLength(1);
    expect(usersRes.rows.filter((u) => u.role === 'player')).toHaveLength(5);

    for (const user of usersRes.rows) {
      const expectedPassword = user.role === 'admin' ? 'admin1234' : 'player1234';
      await expect(verifyPassword(expectedPassword, user.password_hash)).resolves.toBe(true);
      await expect(verifyPassword('wrong-password', user.password_hash)).resolves.toBe(false);
    }

    // 2. Games, offers, categories, stock types
    const gamesCount = await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM games');
    expect(Number(gamesCount.rows[0]!.c)).toBe(3);

    const offersCount = await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM offers');
    expect(Number(offersCount.rows[0]!.c)).toBe(150);

    // Every game has 50 offers covering all 4 categories
    const perGameRes = await pool.query<{ slug: string; offer_count: number; cat_count: number }>(
      `SELECT
         g.slug,
         count(o.id)::int AS offer_count,
         count(DISTINCT o.category)::int AS cat_count
       FROM games g
       LEFT JOIN offers o ON o.game_id = g.id
       GROUP BY g.slug
       ORDER BY g.slug`,
    );
    expect(perGameRes.rows).toEqual([
      { slug: 'aether-rift', offer_count: 50, cat_count: 4 },
      { slug: 'iron-horizon', offer_count: 50, cat_count: 4 },
      { slug: 'neon-drifters', offer_count: 50, cat_count: 4 },
    ]);

    const stockTypesRes = await pool.query<{ stock_type: string }>(
      'SELECT DISTINCT stock_type::text FROM offers',
    );
    expect(stockTypesRes.rows.map((r) => r.stock_type).sort()).toEqual(['numbered', 'pooled']);

    const legendarySkinRes = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM offers WHERE stock_type = 'numbered' AND category = 'skin' AND total_stock = 300`,
    );
    expect(Number(legendarySkinRes.rows[0]!.c)).toBeGreaterThanOrEqual(1);

    // 3. Derived drop states at `now`
    const statesRes = await pool.query<{ state: string; c: string }>(
      `SELECT
         CASE
           WHEN $1::timestamptz < opens_at THEN 'upcoming'
           WHEN $1::timestamptz >= ends_at THEN 'ended'
           WHEN available_count = 0 THEN 'sold_out'
           ELSE 'live'
         END AS state,
         count(*)::text AS c
       FROM offers
       GROUP BY 1`,
      [now.toISOString()],
    );
    const countsByState = Object.fromEntries(statesRes.rows.map((r) => [r.state, Number(r.c)]));
    expect(countsByState.upcoming).toBeGreaterThanOrEqual(20);
    expect(countsByState.live).toBeGreaterThanOrEqual(80);
    expect(countsByState.sold_out).toBe(15);
    expect(countsByState.ended).toBe(20);

    // Exact featured drops at +5 min and +15 min with expected game/category/stock specs
    const featuredRes = await pool.query<{
      slug: string;
      category: string;
      stock_type: string;
      total_stock: number;
      price_cents: number;
      per_player_limit: number;
      opens_at: Date;
    }>(
      `SELECT g.slug, o.category::text, o.stock_type::text, o.total_stock, o.price_cents, o.per_player_limit, o.opens_at
       FROM offers o
       JOIN games g ON g.id = o.game_id
       WHERE o.opens_at > $1::timestamptz
       ORDER BY o.opens_at ASC
       LIMIT 2`,
      [now.toISOString()],
    );
    expect(featuredRes.rows[0]).toMatchObject({
      slug: 'aether-rift',
      category: 'skin',
      stock_type: 'numbered',
      total_stock: 100,
      price_cents: 2499,
      per_player_limit: 2,
    });
    expect(featuredRes.rows[0]!.opens_at.getTime()).toBe(now.getTime() + 5 * 60_000);
    expect(featuredRes.rows[1]).toMatchObject({
      slug: 'iron-horizon',
      category: 'currency_pack',
      stock_type: 'pooled',
      total_stock: 2500,
      price_cents: 4999,
      per_player_limit: 3,
    });
    expect(featuredRes.rows[1]!.opens_at.getTime()).toBe(now.getTime() + 15 * 60_000);

    // 4. Offer-level cross-table invariant reconciliation (0 violations across all 150 offers)
    const offerViolations = await pool.query<{ offer_id: string }>(
      `WITH unit_agg AS (
         SELECT
           offer_id,
           count(*)::int AS total_units,
           min(serial) AS min_serial,
           max(serial) AS max_serial,
           count(DISTINCT serial)::int AS distinct_serials,
           count(*) FILTER (WHERE status = 'available')::int AS avail_units,
           count(*) FILTER (WHERE status = 'reserved')::int AS res_units,
           count(*) FILTER (WHERE status = 'sold')::int AS sold_units
         FROM units
         GROUP BY offer_id
       ),
       order_agg AS (
         SELECT
           offer_id,
           COALESCE(sum(quantity) FILTER (WHERE status = 'confirmed'), 0)::int AS confirmed_qty,
           COALESCE(sum(quantity) FILTER (WHERE status = 'reserved'), 0)::int AS reserved_qty
         FROM orders
         GROUP BY offer_id
       ),
       usage_agg AS (
         SELECT
           offer_id,
           COALESCE(sum(purchased), 0)::int AS purchased_sum,
           COALESCE(sum(held), 0)::int AS held_sum
         FROM player_offer_usage
         GROUP BY offer_id
       )
       SELECT o.id AS offer_id
       FROM offers o
       LEFT JOIN unit_agg u ON u.offer_id = o.id
       LEFT JOIN order_agg ord ON ord.offer_id = o.id
       LEFT JOIN usage_agg usg ON usg.offer_id = o.id
       WHERE
         (o.stock_type = 'pooled' AND COALESCE(u.total_units, 0) <> 0)
         OR (
           o.stock_type = 'numbered' AND (
             COALESCE(u.total_units, 0) <> o.total_stock
             OR u.min_serial <> 1
             OR u.max_serial <> o.total_stock
             OR u.distinct_serials <> o.total_stock
             OR u.avail_units <> o.available_count
             OR u.res_units <> o.reserved_count
             OR u.sold_units <> o.sold_count
           )
         )
         OR o.sold_count <> COALESCE(ord.confirmed_qty, 0)
         OR o.reserved_count <> COALESCE(ord.reserved_qty, 0)
         OR o.sold_count <> COALESCE(usg.purchased_sum, 0)
         OR o.reserved_count <> COALESCE(usg.held_sum, 0)`,
    );
    expect(offerViolations.rows).toEqual([]);

    // 5. Per-(offer_id, recipient_id) usage reconciliation & per_player_limit enforcement
    const usageViolations = await pool.query<{ offer_id: string; player_id: string }>(
      `WITH expected_usage AS (
         SELECT
           offer_id,
           recipient_id AS player_id,
           COALESCE(sum(quantity) FILTER (WHERE status = 'reserved'), 0)::int AS expected_held,
           COALESCE(sum(quantity) FILTER (WHERE status = 'confirmed'), 0)::int AS expected_purchased
         FROM orders
         WHERE status IN ('reserved', 'confirmed')
         GROUP BY offer_id, recipient_id
       )
       SELECT
         COALESCE(u.offer_id, e.offer_id) AS offer_id,
         COALESCE(u.player_id, e.player_id) AS player_id
       FROM player_offer_usage u
       FULL OUTER JOIN expected_usage e
         ON e.offer_id = u.offer_id AND e.player_id = u.player_id
       JOIN offers o ON o.id = COALESCE(u.offer_id, e.offer_id)
       WHERE
         COALESCE(u.held, 0) <> COALESCE(e.expected_held, 0)
         OR COALESCE(u.purchased, 0) <> COALESCE(e.expected_purchased, 0)
         OR (COALESCE(u.held, 0) + COALESCE(u.purchased, 0)) > o.per_player_limit`,
    );
    expect(usageViolations.rows).toEqual([]);

    // 6. Numbered orders.serials match exact sold units for the same offer; pooled orders have serials IS NULL
    const serialViolations = await pool.query<{ id: string }>(
      `WITH unit_serials AS (
         SELECT
           offer_id,
           order_id,
           array_agg(serial ORDER BY serial) AS actual_serials,
           bool_and(status = 'sold') AS all_sold
         FROM units
         WHERE order_id IS NOT NULL
         GROUP BY offer_id, order_id
       )
       SELECT ord.id
       FROM orders ord
       JOIN offers o ON o.id = ord.offer_id
       LEFT JOIN unit_serials u ON u.order_id = ord.id AND u.offer_id = ord.offer_id
       WHERE
         (o.stock_type = 'pooled' AND (ord.serials IS NOT NULL OR u.order_id IS NOT NULL))
         OR (
           o.stock_type = 'numbered' AND ord.status = 'confirmed' AND (
             ord.serials IS NULL
             OR array_length(ord.serials, 1) <> ord.quantity
             OR u.actual_serials IS DISTINCT FROM ord.serials
             OR NOT u.all_sold
           )
         )`,
    );
    expect(serialViolations.rows).toEqual([]);

    // No unit may reference a mismatched offer's order or a non-active (expired/payment_failed) order
    const orphanUnitOrders = await pool.query<{ offer_id: string; serial: number }>(
      `SELECT u.offer_id, u.serial
       FROM units u
       JOIN orders ord ON ord.id = u.order_id
       WHERE u.offer_id <> ord.offer_id
          OR ord.status NOT IN ('reserved', 'confirmed')`,
    );
    expect(orphanUnitOrders.rows).toEqual([]);

    // 7. Confirmed orders have exact payment amounts, succeeded status, and applied webhook event
    const paymentViolations = await pool.query<{ id: string }>(
      `SELECT ord.id
       FROM orders ord
       JOIN offers o ON o.id = ord.offer_id
       LEFT JOIN payments p ON p.order_id = ord.id
       LEFT JOIN webhook_events w ON w.payment_id = p.id AND w.result = 'applied'
       WHERE ord.status = 'confirmed'
       GROUP BY ord.id, o.price_cents, p.id, p.status, p.amount_cents
       HAVING
         p.id IS NULL
         OR p.status <> 'succeeded'
         OR p.amount_cents <> ord.amount_cents
         OR ord.amount_cents <> (o.price_cents * ord.quantity)
         OR count(w.id) < 1`,
    );
    expect(paymentViolations.rows).toEqual([]);

    // 8. Live offers have 0 usage/orders
    const liveOrders = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c
       FROM orders ord
       JOIN offers o ON o.id = ord.offer_id
       WHERE o.opens_at <= $1::timestamptz AND o.ends_at > $1::timestamptz AND o.available_count > 0`,
      [now.toISOString()],
    );
    expect(Number(liveOrders.rows[0]!.c)).toBe(0);

    // 9. At least one gift order with a claimed gift_claims row, and all gift_claims/order timestamps are consistent
    const giftCount = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c
       FROM gift_claims gc
       JOIN orders o ON o.id = gc.order_id
       WHERE o.buyer_id <> o.recipient_id AND gc.claimed_at IS NOT NULL`,
    );
    expect(Number(giftCount.rows[0]!.c)).toBeGreaterThanOrEqual(1);

    const invalidGiftOrOrderTime = await pool.query<{ id: string }>(
      `SELECT o.id
       FROM orders o
       LEFT JOIN gift_claims gc ON gc.order_id = o.id
       WHERE (o.confirmed_at IS NOT NULL AND o.confirmed_at < o.created_at)
          OR (gc.order_id IS NOT NULL AND (o.buyer_id = o.recipient_id OR (gc.claimed_at IS NOT NULL AND gc.claimed_at > gc.expires_at)))`,
    );
    expect(invalidGiftOrOrderTime.rows).toEqual([]);
  }

  it('seeds deterministic data satisfying all invariants and is idempotent', async () => {
    const first = await seedDatabase(mainPool, fakeClock);
    expect(first.seeded).toBe(true);
    expect(first.games).toBe(3);
    expect(first.offers).toBe(150);
    expect(first.users).toBe(6);
    expect(first.units).toBeGreaterThanOrEqual(2500);
    expect(first.units).toBeLessThanOrEqual(4500);
    expect(first.orders).toBeGreaterThan(0);

    await assertAllInvariants(mainPool, baseNow);

    const countQuery = `SELECT
      (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM games) AS games,
      (SELECT count(*)::int FROM offers) AS offers,
      (SELECT count(*)::int FROM units) AS units,
      (SELECT count(*)::int FROM orders) AS orders`;
    const beforeCounts = (await mainPool.query(countQuery)).rows[0];
    const beforeFeatured = await mainPool.query<{ opens_at: Date }>(
      `SELECT opens_at FROM offers WHERE opens_at > $1::timestamptz ORDER BY opens_at ASC LIMIT 1`,
      [baseNow.toISOString()],
    );

    const executedSql: string[] = [];
    const spyMainPool = new Proxy(mainPool, {
      get(target, prop, receiver) {
        if (prop === 'query') {
          return (...args: unknown[]) => {
            const first = args[0];
            const sql =
              typeof first === 'string' ? first : ((first as { text?: string }).text ?? '');
            executedSql.push(sql);
            return (target.query as (...a: unknown[]) => unknown)(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const skipLogs: Array<{ obj: Record<string, unknown>; msg: string }> = [];
    const second = await seedDatabase(
      spyMainPool,
      new FakeClock(new Date(baseNow.getTime() + 60_000)),
      {
        logger: {
          info: (obj, msg) => {
            skipLogs.push({ obj, msg });
          },
        },
      },
    );
    expect(executedSql).toEqual(['SELECT EXISTS (SELECT 1 FROM games) AS seeded']);
    expect(skipLogs).toHaveLength(1);
    expect(skipLogs[0]!.msg).toBe('Database already seeded, skipping');
    expect(second).toEqual({
      seeded: false,
      games: 0,
      offers: 0,
      units: 0,
      users: 0,
      orders: 0,
    });

    const afterCounts = (await mainPool.query(countQuery)).rows[0];
    expect(afterCounts).toEqual(beforeCounts);

    const afterFeatured = await mainPool.query<{ opens_at: Date }>(
      `SELECT opens_at FROM offers WHERE opens_at > $1::timestamptz ORDER BY opens_at ASC LIMIT 1`,
      [baseNow.toISOString()],
    );
    expect(afterFeatured.rows[0]!.opens_at.getTime()).toBe(
      beforeFeatured.rows[0]!.opens_at.getTime(),
    );
  });

  it('wipes all tables including sessions and shifts relative timestamps on reset', async () => {
    // Self-contained pre-state so this test never relies on prior test execution order.
    const initial = await seedDatabase(resetPool, fakeClock);
    expect(initial.seeded).toBe(true);

    const sentinelUserId = randomUUID();
    await resetPool.query(
      `INSERT INTO users (id, username, display_name, password_hash, role)
       VALUES ($1, 'sentinel_user', 'Sentinel', 'scrypt$16384$8$1$00$00', 'player')`,
      [sentinelUserId],
    );
    await resetPool.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, $3)`,
      [Buffer.alloc(32, 7), sentinelUserId, new Date(baseNow.getTime() + 3600_000)],
    );

    const laterNow = new Date(baseNow.getTime() + 3 * 3600_000);
    const laterClock = new FakeClock(laterNow);

    const resetResult = await seedDatabase(resetPool, laterClock, { reset: true });
    expect(resetResult.seeded).toBe(true);
    expect(resetResult.offers).toBe(150);

    const sessionsCount = await resetPool.query<{ c: string }>(
      'SELECT count(*)::text AS c FROM sessions',
    );
    expect(Number(sessionsCount.rows[0]!.c)).toBe(0);

    const sentinelCheck = await resetPool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM users WHERE username = 'sentinel_user'`,
    );
    expect(Number(sentinelCheck.rows[0]!.c)).toBe(0);

    await assertAllInvariants(resetPool, laterNow);
  });

  it('handles 5 concurrent boot calls safely with advisory lock', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => seedDatabase(concurrentPool, fakeClock)),
    );

    const winners = results.filter((r) => r.seeded);
    const losers = results.filter((r) => !r.seeded);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(4);
    expect(winners[0]!.offers).toBe(150);
    expect(winners[0]!.users).toBe(6);
    for (const loser of losers) {
      expect(loser).toEqual({
        seeded: false,
        games: 0,
        offers: 0,
        units: 0,
        users: 0,
        orders: 0,
      });
    }

    await assertAllInvariants(concurrentPool, baseNow);
  });
});
