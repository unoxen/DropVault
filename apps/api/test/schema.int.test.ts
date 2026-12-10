import { randomUUID } from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/db/migrate.js';

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.warn('Skipping schema.int.test.ts: DATABASE_URL is unset');
}

async function expectPgErrorCode(promise: Promise<unknown>, expectedCode: string): Promise<void> {
  try {
    await promise;
    expect.fail(`Expected PG error ${expectedCode}, but query succeeded`);
  } catch (err) {
    const code = (err as { code?: string }).code;
    expect(code).toBe(expectedCode);
  }
}

describe.skipIf(!databaseUrl)('schema constraints integration', () => {
  const tempDbName = `dropvault_schema_${randomUUID().replace(/-/g, '')}`;
  let adminPool: pg.Pool;
  let testPool: pg.Pool;

  const userId = randomUUID();
  const gameId = randomUUID();
  const offerId = randomUUID();
  const orderId = randomUUID();
  const orderIdemKey = randomUUID();
  const paymentId = randomUUID();

  const t0 = new Date('2026-06-01T12:00:00.000Z');
  const t1 = new Date('2026-06-02T12:00:00.000Z');

  beforeAll(async () => {
    adminPool = new pg.Pool({ connectionString: databaseUrl });
    await adminPool.query(`CREATE DATABASE "${tempDbName}"`);

    const targetUrl = new URL(databaseUrl!);
    targetUrl.pathname = `/${tempDbName}`;
    testPool = new pg.Pool({ connectionString: targetUrl.toString(), max: 5 });

    const migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations');
    await runMigrations(testPool, migrationsDir);

    await testPool.query(
      `INSERT INTO users (id, username, display_name, password_hash, role)
       VALUES ($1, 'tester', 'Tester', 'scrypt$16384$8$1$00$00', 'player')`,
      [userId],
    );
    await testPool.query(
      `INSERT INTO games (id, slug, name) VALUES ($1, 'test-game', 'Test Game')`,
      [gameId],
    );
    await testPool.query(
      `INSERT INTO offers (
         id, game_id, title, description, category, price_cents, stock_type,
         total_stock, available_count, reserved_count, sold_count, per_player_limit,
         opens_at, ends_at, created_at
       ) VALUES ($1, $2, 'Valid Offer', '', 'skin', 1999, 'numbered', 10, 10, 0, 0, 2, $3, $4, $3)`,
      [offerId, gameId, t0, t1],
    );
    await testPool.query(
      `INSERT INTO orders (
         id, offer_id, buyer_id, recipient_id, quantity, serials, amount_cents,
         status, expires_at, created_at, idempotency_key
       ) VALUES ($1, $2, $3, $3, 1, ARRAY[1], 1999, 'reserved', $4, $5, $6)`,
      [orderId, offerId, userId, t1, t0, orderIdemKey],
    );
    await testPool.query(
      `INSERT INTO payments (id, order_id, amount_cents, status, created_at, updated_at)
       VALUES ($1, $2, 1999, 'pending', $3, $3)`,
      [paymentId, orderId, t0],
    );
  });

  afterAll(async () => {
    await testPool?.end().catch(() => {});
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`).catch(() => {});
      await adminPool.end().catch(() => {});
    }
  });

  it('enforces offers CHECK constraints', async () => {
    // Broken counter sum: 9 + 0 + 0 != 10
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO offers (
           id, game_id, title, description, category, price_cents, stock_type,
           total_stock, available_count, reserved_count, sold_count, per_player_limit,
           opens_at, ends_at, created_at
         ) VALUES ($1, $2, 'Bad Sum', '', 'skin', 100, 'pooled', 10, 9, 0, 0, 1, $3, $4, $3)`,
        [randomUUID(), gameId, t0, t1],
      ),
      '23514',
    );

    // Negative available_count
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO offers (
           id, game_id, title, description, category, price_cents, stock_type,
           total_stock, available_count, reserved_count, sold_count, per_player_limit,
           opens_at, ends_at, created_at
         ) VALUES ($1, $2, 'Neg Avail', '', 'skin', 100, 'pooled', 10, -1, 11, 0, 1, $3, $4, $3)`,
        [randomUUID(), gameId, t0, t1],
      ),
      '23514',
    );

    // ends_at <= opens_at
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO offers (
           id, game_id, title, description, category, price_cents, stock_type,
           total_stock, available_count, reserved_count, sold_count, per_player_limit,
           opens_at, ends_at, created_at
         ) VALUES ($1, $2, 'Bad Window', '', 'skin', 100, 'pooled', 10, 10, 0, 0, 1, $3, $3, $3)`,
        [randomUUID(), gameId, t0],
      ),
      '23514',
    );

    // price_cents <= 0
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO offers (
           id, game_id, title, description, category, price_cents, stock_type,
           total_stock, available_count, reserved_count, sold_count, per_player_limit,
           opens_at, ends_at, created_at
         ) VALUES ($1, $2, 'Zero Price', '', 'skin', 0, 'pooled', 10, 10, 0, 0, 1, $3, $4, $3)`,
        [randomUUID(), gameId, t0, t1],
      ),
      '23514',
    );
  });

  it('enforces units CHECK and UNIQUE constraints', async () => {
    // available with non-null order_id
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO units (offer_id, serial, status, order_id) VALUES ($1, 1, 'available', $2)`,
        [offerId, orderId],
      ),
      '23514',
    );

    // reserved with null order_id
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO units (offer_id, serial, status, order_id) VALUES ($1, 2, 'reserved', NULL)`,
        [offerId],
      ),
      '23514',
    );

    // duplicate (offer_id, serial)
    await testPool.query(
      `INSERT INTO units (offer_id, serial, status, order_id) VALUES ($1, 3, 'available', NULL)`,
      [offerId],
    );
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO units (offer_id, serial, status, order_id) VALUES ($1, 3, 'available', NULL)`,
        [offerId],
      ),
      '23505',
    );
  });

  it('enforces orders CHECK and UNIQUE constraints', async () => {
    // confirmed with null receipt_id
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO orders (
           id, offer_id, buyer_id, recipient_id, quantity, amount_cents,
           status, expires_at, created_at, confirmed_at, idempotency_key, receipt_id
         ) VALUES ($1, $2, $3, $3, 1, 1999, 'confirmed', $4, $5, $5, $6, NULL)`,
        [randomUUID(), offerId, userId, t1, t0, randomUUID()],
      ),
      '23514',
    );

    // reserved with non-null receipt_id
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO orders (
           id, offer_id, buyer_id, recipient_id, quantity, amount_cents,
           status, expires_at, created_at, idempotency_key, receipt_id
         ) VALUES ($1, $2, $3, $3, 1, 1999, 'reserved', $4, $5, $6, 'rcpt_bad')`,
        [randomUUID(), offerId, userId, t1, t0, randomUUID()],
      ),
      '23514',
    );

    // confirmed with null confirmed_at
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO orders (
           id, offer_id, buyer_id, recipient_id, quantity, amount_cents,
           status, expires_at, created_at, confirmed_at, idempotency_key, receipt_id
         ) VALUES ($1, $2, $3, $3, 1, 1999, 'confirmed', $4, $5, NULL, $6, 'rcpt_missing_time')`,
        [randomUUID(), offerId, userId, t1, t0, randomUUID()],
      ),
      '23514',
    );

    // expires_at <= created_at
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO orders (
           id, offer_id, buyer_id, recipient_id, quantity, amount_cents,
           status, expires_at, created_at, idempotency_key
         ) VALUES ($1, $2, $3, $3, 1, 1999, 'reserved', $4, $4, $5)`,
        [randomUUID(), offerId, userId, t0, randomUUID()],
      ),
      '23514',
    );

    // duplicate (buyer_id, idempotency_key)
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO orders (
           id, offer_id, buyer_id, recipient_id, quantity, amount_cents,
           status, expires_at, created_at, idempotency_key
         ) VALUES ($1, $2, $3, $3, 1, 1999, 'reserved', $4, $5, $6)`,
        [randomUUID(), offerId, userId, t1, t0, orderIdemKey],
      ),
      '23505',
    );
  });

  it('enforces player_offer_usage, payments, and webhook_events constraints', async () => {
    // negative held
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO player_offer_usage (offer_id, player_id, held, purchased) VALUES ($1, $2, -1, 0)`,
        [offerId, userId],
      ),
      '23514',
    );

    // negative purchased
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO player_offer_usage (offer_id, player_id, held, purchased) VALUES ($1, $2, 0, -1)`,
        [offerId, userId],
      ),
      '23514',
    );

    // duplicate payment order_id
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO payments (id, order_id, amount_cents, status, created_at, updated_at)
         VALUES ($1, $2, 1999, 'pending', $3, $3)`,
        [randomUUID(), orderId, t0],
      ),
      '23505',
    );

    // invalid webhook_events.result
    await expectPgErrorCode(
      testPool.query(
        `INSERT INTO webhook_events (payment_id, provider_event_id, event_type, payload, received_at, result)
         VALUES ($1, 'evt_1', 'payment.succeeded', '{}'::jsonb, $2, 'invalid_result')`,
        [paymentId, t0],
      ),
      '23514',
    );
  });
});
