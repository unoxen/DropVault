import { randomUUID } from 'node:crypto';
import { ErrorBody, ErrorCode } from '@dropvault/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SystemClock } from '../src/clock.js';
import type { AppConfig } from '../src/config.js';
import { createPool, withTransaction } from '../src/db/pool.js';
import { buildServer } from '../src/http/server.js';

const databaseUrl = process.env.DATABASE_URL;
const requireDb = process.env.CI === 'true' || process.env.REQUIRE_DB === 'true';

if (!databaseUrl) {
  if (requireDb) {
    throw new Error('pool.int.test.ts requires DATABASE_URL when CI=true or REQUIRE_DB=true');
  }
  console.warn('Skipping pool.int.test.ts: DATABASE_URL is unset');
}

describe.skipIf(!databaseUrl)('createPool and withTransaction integration', () => {
  const tempDbName = `dropvault_pool_${randomUUID().replace(/-/g, '')}`;
  let adminPool: pg.Pool;
  let pool: pg.Pool;
  let targetDbUrl: string;

  beforeAll(async () => {
    adminPool = new pg.Pool({ connectionString: databaseUrl });
    await adminPool.query(`CREATE DATABASE "${tempDbName}"`);

    const url = new URL(databaseUrl!);
    url.pathname = `/${tempDbName}`;
    targetDbUrl = url.toString();

    // Small pool (max 2) so any leaked client on rollback immediately exhausts the pool.
    pool = createPool({ DATABASE_URL: targetDbUrl, DB_POOL_MAX: 2 });
    await pool.query('CREATE TABLE tx_probe (id int primary key, val text not null)');
    await pool.query(`INSERT INTO tx_probe (id, val) VALUES (1, 'initial')`);
  });

  afterAll(async () => {
    await pool?.end().catch(() => {});
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`).catch(() => {});
      await adminPool.end().catch(() => {});
    }
  });

  it('configures lock_timeout, statement_timeout, and idle_in_transaction_session_timeout', async () => {
    const res = await pool.query<{
      lock_timeout: string;
      statement_timeout: string;
      idle_tx_timeout: string;
    }>(
      `SELECT
         current_setting('lock_timeout') AS lock_timeout,
         current_setting('statement_timeout') AS statement_timeout,
         current_setting('idle_in_transaction_session_timeout') AS idle_tx_timeout`,
    );

    expect(res.rows[0]).toEqual({
      lock_timeout: '3s',
      statement_timeout: '5s',
      idle_tx_timeout: '10s',
    });
  });

  it('commits on success, rolls back writes on error, and releases clients without leaking', async () => {
    await withTransaction(pool, async (client) => {
      await client.query(`INSERT INTO tx_probe (id, val) VALUES (2, 'committed')`);
    });

    // Run more failing transactions than DB_POOL_MAX (2) to prove clients are always released.
    for (let i = 0; i < 4; i++) {
      await expect(
        withTransaction(pool, async (client) => {
          await client.query(`INSERT INTO tx_probe (id, val) VALUES ($1, 'rolled_back')`, [
            100 + i,
          ]);
          throw new Error(`boom-${i}`);
        }),
      ).rejects.toThrow(`boom-${i}`);
    }

    const rows = await pool.query<{ id: number; val: string }>(
      'SELECT id, val FROM tx_probe ORDER BY id',
    );
    expect(rows.rows).toEqual([
      { id: 1, val: 'initial' },
      { id: 2, val: 'committed' },
    ]);
  });

  it('maps real PostgreSQL 57014 statement timeout and 55P03 lock timeout to 503 SERVER_BUSY', async () => {
    const config: AppConfig = {
      APP_ENV: 'local',
      PORT: 3000,
      DATABASE_URL: targetDbUrl,
      DB_POOL_MAX: 2,
      LOG_LEVEL: 'silent',
      PUBLIC_APP_URL: 'http://localhost:5173',
      PAYMENTS_PUBLIC_URL: 'http://localhost:4000',
      PAYMENTS_INTERNAL_URL: 'http://localhost:4000',
      WEBHOOK_SECRET: 'a'.repeat(32),
      PROVIDER_API_KEY: 'b'.repeat(32),
      TEST_CONTROLS: false,
      RESERVATION_TTL_SECONDS: 420,
      GIFT_CLAIM_TTL_HOURS: 72,
      SESSION_TTL_HOURS: 24,
    };

    const app = buildServer({ config, pool, clock: new SystemClock(), version: '0.1.0' });
    app.get('/api/test-stmt-timeout', async () => {
      await withTransaction(pool, async (client) => {
        await client.query(`SET LOCAL statement_timeout = '20ms'`);
        await client.query('SELECT pg_sleep(0.25)');
      });
      return { ok: true };
    });

    app.get('/api/test-lock-timeout', async () => {
      await withTransaction(pool, async (client) => {
        await client.query(`SET LOCAL lock_timeout = '50ms'`);
        await client.query('SELECT val FROM tx_probe WHERE id = 1 FOR UPDATE');
      });
      return { ok: true };
    });

    try {
      // 1. Real PG 57014 statement timeout
      const stmtRes = await app.inject({ method: 'GET', url: '/api/test-stmt-timeout' });
      expect(stmtRes.statusCode).toBe(503);
      expect(stmtRes.headers['retry-after']).toBe('1');
      expect(stmtRes.headers['cache-control']).toBe('no-store');
      expect(ErrorBody.parse(stmtRes.json()).code).toBe(ErrorCode.SERVER_BUSY);

      // 2. Real PG 55P03 lock timeout: hold row lock on separate client while route tries FOR UPDATE
      const blocker = await pool.connect();
      try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT val FROM tx_probe WHERE id = 1 FOR UPDATE');

        const lockRes = await app.inject({ method: 'GET', url: '/api/test-lock-timeout' });
        expect(lockRes.statusCode).toBe(503);
        expect(lockRes.headers['retry-after']).toBe('1');
        expect(lockRes.headers['cache-control']).toBe('no-store');
        expect(ErrorBody.parse(lockRes.json()).code).toBe(ErrorCode.SERVER_BUSY);
      } finally {
        await blocker.query('ROLLBACK').catch(() => {});
        blocker.release();
      }
    } finally {
      await app.close();
    }
  });

  it('handles real pg_terminate_backend on an idle client via onError and recovers on next query', async () => {
    const capturedErrors: Error[] = [];
    const termPool = createPool(
      { DATABASE_URL: targetDbUrl, DB_POOL_MAX: 1 },
      { onError: (err) => capturedErrors.push(err) },
    );

    try {
      const client = await termPool.connect();
      let backendPid: number;
      try {
        const pidRes = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
        backendPid = pidRes.rows[0]!.pid;
      } finally {
        client.release();
      }

      await adminPool.query('SELECT pg_terminate_backend($1)', [backendPid]);

      const deadline = Date.now() + 2_000;
      while (capturedErrors.length === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10));
      }

      expect(capturedErrors.length).toBeGreaterThanOrEqual(1);
      expect((capturedErrors[0] as { code?: string }).code).toBe('57P01');

      const recoveryRes = await termPool.query<{ ok: number }>('SELECT 1 AS ok');
      expect(recoveryRes.rows[0]?.ok).toBe(1);
    } finally {
      await termPool.end().catch(() => {});
    }
  });
});
