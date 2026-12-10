import { randomUUID } from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyPassword } from '../src/auth/password.js';
import type { Clock } from '../src/clock.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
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
  const tempDbName = `dropvault_seed_${randomUUID().replace(/-/g, '')}`;
  const concurrentDbName = `dropvault_seed_conc_${randomUUID().replace(/-/g, '')}`;
  let adminPool: pg.Pool;
  let testPool: pg.Pool;
  let concurrentPool: pg.Pool;

  const baseNow = new Date('2026-06-01T12:00:00.000Z');
  const fakeClock = new FakeClock(baseNow);
  const migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations');

  beforeAll(async () => {
    adminPool = new pg.Pool({ connectionString: databaseUrl });
    await adminPool.query(`CREATE DATABASE "${tempDbName}"`);
    await adminPool.query(`CREATE DATABASE "${concurrentDbName}"`);

    const targetUrl = new URL(databaseUrl!);
    targetUrl.pathname = `/${tempDbName}`;
    testPool = new pg.Pool({ connectionString: targetUrl.toString(), max: 5 });

    const concUrl = new URL(databaseUrl!);
    concUrl.pathname = `/${concurrentDbName}`;
    concurrentPool = new pg.Pool({ connectionString: concUrl.toString(), max: 5 });

    await runMigrations(testPool, migrationsDir);
    await runMigrations(concurrentPool, migrationsDir);
  });

  afterAll(async () => {
    await testPool?.end().catch(() => {});
    await concurrentPool?.end().catch(() => {});
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`).catch(() => {});
      await adminPool
        .query(`DROP DATABASE IF EXISTS "${concurrentDbName}" WITH (FORCE)`)
        .catch(() => {});
      await adminPool.end().catch(() => {});
    }
  });

  async function assertAllInvariants(pool: pg.Pool, now: Date): Promise<void> {
    // 1. Users and passwords
    const usersRes = await pool.query<{ username: string; role: string; password_hash: string }>(
      'SELECT username, role::text, password_hash FROM users ORDER BY username',
    );
    expect(usersRes.rows).toHaveLength(6);
    expect(usersRes.rows.filter((u) => u.role === 'admin')).toHaveLength(1);
    expect(usersRes.rows.filter((u) => u.role === 'player')).toHaveLength(5);

    const adminRow = usersRes.rows.find((u) => u.username === 'admin')!;
    const player1Row = usersRes.rows.find((u) => u.username === 'player1')!;
    await expect(verifyPassword('admin1234', adminRow.password_hash)).resolves.toBe(true);
    await expect(verifyPassword('player1234', player1Row.password_hash)).resolves.toBe(true);

    // 2. Games, offers, categories, stock types
    const gamesCount = await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM games');
    expect(Number(gamesCount.rows[0]!.c)).toBe(3);

    const offersCount = await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM offers');
    expect(Number(offersCount.rows[0]!.c)).toBe(150);

    const categoriesRes = await pool.query<{ category: string }>(
      'SELECT DISTINCT category::text FROM offers',
    );
    expect(categoriesRes.rows.map((r) => r.category).sort()).toEqual([
      'battle_pass',
      'bundle',
      'currency_pack',
      'skin',
    ]);

    const stockTypesRes = await pool.query<{ stock_type: string }>(
      'SELECT DISTINCT stock_type::text FROM offers',
    );
    expect(stockTypesRes.rows.map((r) => r.stock_type).sort()).toEqual(['numbered', 'pooled']);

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

    // Exact featured drops at +5 min and +15 min
    const featuredRes = await pool.query<{ opens_at: Date }>(
      `SELECT opens_at FROM offers WHERE opens_at > $1::timestamptz ORDER BY opens_at ASC LIMIT 2`,
      [now.toISOString()],
    );
    expect(featuredRes.rows[0]!.opens_at.getTime()).toBe(now.getTime() + 5 * 60_000);
    expect(featuredRes.rows[1]!.opens_at.getTime()).toBe(now.getTime() + 15 * 60_000);

    // 4. Full cross-table invariant reconciliation (0 violations across all 150 offers)
    const violationsRes = await pool.query<{ offer_id: string }>(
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
    expect(violationsRes.rows).toEqual([]);

    // 5. Every confirmed order has a succeeded payment and at least one webhook_events row
    const missingPayOrWebhook = await pool.query<{ id: string }>(
      `SELECT o.id
       FROM orders o
       LEFT JOIN payments p ON p.order_id = o.id AND p.status = 'succeeded'
       LEFT JOIN webhook_events w ON w.payment_id = p.id
       WHERE o.status = 'confirmed'
       GROUP BY o.id, p.id
       HAVING p.id IS NULL OR count(w.id) < 1`,
    );
    expect(missingPayOrWebhook.rows).toEqual([]);

    // 6. Live offers have 0 usage/orders
    const liveOrders = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c
       FROM orders ord
       JOIN offers o ON o.id = ord.offer_id
       WHERE o.opens_at <= $1::timestamptz AND o.ends_at > $1::timestamptz AND o.available_count > 0`,
      [now.toISOString()],
    );
    expect(Number(liveOrders.rows[0]!.c)).toBe(0);

    // 7. At least one gift order with a claimed gift_claims row
    const giftCount = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c
       FROM gift_claims gc
       JOIN orders o ON o.id = gc.order_id
       WHERE o.buyer_id <> o.recipient_id AND gc.claimed_at IS NOT NULL`,
    );
    expect(Number(giftCount.rows[0]!.c)).toBeGreaterThanOrEqual(1);
  }

  it('seeds deterministic data satisfying all invariants and is idempotent', async () => {
    const first = await seedDatabase(testPool, fakeClock);
    expect(first.seeded).toBe(true);
    expect(first.games).toBe(3);
    expect(first.offers).toBe(150);
    expect(first.users).toBe(6);
    expect(first.units).toBeGreaterThanOrEqual(2500);
    expect(first.units).toBeLessThanOrEqual(4500);
    expect(first.orders).toBeGreaterThan(0);

    await assertAllInvariants(testPool, baseNow);

    const beforeFeatured = await testPool.query<{ opens_at: Date }>(
      `SELECT opens_at FROM offers WHERE opens_at > $1::timestamptz ORDER BY opens_at ASC LIMIT 1`,
      [baseNow.toISOString()],
    );

    const second = await seedDatabase(
      testPool,
      new FakeClock(new Date(baseNow.getTime() + 60_000)),
    );
    expect(second).toEqual({
      seeded: false,
      games: 0,
      offers: 0,
      units: 0,
      users: 0,
      orders: 0,
    });

    const afterFeatured = await testPool.query<{ opens_at: Date }>(
      `SELECT opens_at FROM offers WHERE opens_at > $1::timestamptz ORDER BY opens_at ASC LIMIT 1`,
      [baseNow.toISOString()],
    );
    expect(afterFeatured.rows[0]!.opens_at.getTime()).toBe(
      beforeFeatured.rows[0]!.opens_at.getTime(),
    );
  });

  it('supports reset mode shifting relative timestamps cleanly', async () => {
    const laterNow = new Date(baseNow.getTime() + 3 * 3600_000);
    const laterClock = new FakeClock(laterNow);

    const resetResult = await seedDatabase(testPool, laterClock, { reset: true });
    expect(resetResult.seeded).toBe(true);
    expect(resetResult.offers).toBe(150);

    await assertAllInvariants(testPool, laterNow);
  });

  it('handles concurrent boot calls safely with advisory lock', async () => {
    const [resA, resB] = await Promise.all([
      seedDatabase(concurrentPool, fakeClock),
      seedDatabase(concurrentPool, fakeClock),
    ]);

    const results = [resA, resB];
    expect(results.filter((r) => r.seeded)).toHaveLength(1);
    expect(results.filter((r) => !r.seeded)).toHaveLength(1);

    await assertAllInvariants(concurrentPool, baseNow);
  });
});
