import { ErrorBody, HealthResponse } from '@dropvault/shared';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { SystemClock } from '../src/clock.js';
import type { AppConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { buildServer } from '../src/http/server.js';

const databaseUrl = process.env.DATABASE_URL;

function makeConfig(): AppConfig {
  return {
    APP_ENV: 'local',
    PORT: 3000,
    DATABASE_URL: databaseUrl ?? 'postgres://dropvault:placeholder@127.0.0.1:5432/dropvault',
    DB_POOL_MAX: 5,
    LOG_LEVEL: 'silent',
    PUBLIC_APP_URL: 'http://localhost:5173',
    WEBHOOK_SECRET: 'a'.repeat(32),
    PROVIDER_API_KEY: 'b'.repeat(32),
    TEST_CONTROLS: false,
    RESERVATION_TTL_SECONDS: 420,
    GIFT_CLAIM_TTL_HOURS: 72,
  };
}

describe('GET /api/health and error envelope', () => {
  const poolsToClose: pg.Pool[] = [];

  afterAll(async () => {
    await Promise.all(poolsToClose.map((p) => p.end().catch(() => {})));
  });

  it.skipIf(!databaseUrl)('returns 200 with HealthResponse when DB is up', async () => {
    const config = makeConfig();
    const pool = createPool(config);
    poolsToClose.push(pool);
    const app = buildServer({ config, pool, clock: new SystemClock(), version: '0.1.0' });

    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBeTruthy();

    const parsed = HealthResponse.safeParse(res.json());
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.status).toBe('ok');
      expect(parsed.data.db).toBe('up');
      expect(parsed.data.clockOffsetMs).toBe(0);
    }
    await app.close();
  });

  it('returns 503 with db: down when DB is unreachable', async () => {
    const config = makeConfig();
    const downPool = new pg.Pool({
      connectionString: 'postgres://dropvault:invalid@127.0.0.1:59999/dropvault',
      connectionTimeoutMillis: 500,
    });
    poolsToClose.push(downPool);
    const app = buildServer({ config, pool: downPool, clock: new SystemClock(), version: '0.1.0' });

    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(503);

    const parsed = HealthResponse.safeParse(res.json());
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.status).toBe('degraded');
      expect(parsed.data.db).toBe('down');
    }
    await app.close();
  });

  it('returns 404 ErrorBody with matching requestId on unknown /api/* route', async () => {
    const config = makeConfig();
    const pool = new pg.Pool({
      connectionString: 'postgres://dropvault:invalid@127.0.0.1:59999/dropvault',
      connectionTimeoutMillis: 500,
    });
    poolsToClose.push(pool);
    const app = buildServer({ config, pool, clock: new SystemClock(), version: '0.1.0' });

    const res = await app.inject({ method: 'GET', url: '/api/x' });
    expect(res.statusCode).toBe(404);
    const headerReqId = res.headers['x-request-id'];
    expect(headerReqId).toBeTruthy();

    const parsed = ErrorBody.safeParse(res.json());
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.code).toBe('NOT_FOUND');
      expect(parsed.data.requestId).toBe(headerReqId);
    }
    await app.close();
  });
});
