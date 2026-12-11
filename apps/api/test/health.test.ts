import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { ErrorBody, HealthResponse } from '@dropvault/shared';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import type { Clock } from '../src/clock.js';
import type { AppConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { buildServer } from '../src/http/server.js';
import { getTestDatabaseUrl } from './helpers/db-env.js';

const databaseUrl = getTestDatabaseUrl('health.test.ts');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class FixedClock implements Clock {
  constructor(
    private readonly fixedNow: Date,
    private readonly offset = 0,
  ) {}

  now(): Date {
    return new Date(this.fixedNow.getTime());
  }

  offsetMs(): number {
    return this.offset;
  }
}

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    APP_ENV: 'local',
    PORT: 3000,
    DATABASE_URL: databaseUrl ?? 'postgres://dropvault:placeholder@127.0.0.1:5432/dropvault',
    DB_POOL_MAX: 5,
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
    ...overrides,
  };
}

const failingPool = {
  query: async () => {
    throw new Error('ECONNREFUSED');
  },
} as unknown as pg.Pool;

describe('GET /api/health, request-id, cache headers, and SPA fallback', () => {
  const poolsToClose: pg.Pool[] = [];
  const tempDirs: string[] = [];

  afterAll(async () => {
    await Promise.all(poolsToClose.map((p) => p.end().catch(() => {})));
    await Promise.all(tempDirs.map((d) => rm(d, { recursive: true, force: true }).catch(() => {})));
  });

  it.skipIf(!databaseUrl)(
    'returns 200 with deterministic Clock time/offset when DB is up',
    async () => {
      const config = makeConfig();
      const pool = createPool(config);
      poolsToClose.push(pool);

      const fixedTime = new Date('2026-07-01T10:20:30.000Z');
      const clock = new FixedClock(fixedTime, 45_000);
      const app = buildServer({ config, pool, clock, version: '0.1.0' });

      const res = await app.inject({ method: 'GET', url: '/api/health' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['x-request-id']).toMatch(UUID_RE);

      const parsed = HealthResponse.parse(res.json());
      expect(parsed.status).toBe('ok');
      expect(parsed.db).toBe('up');
      expect(parsed.serverTime).toBe(fixedTime.toISOString());
      expect(parsed.clockOffsetMs).toBe(45_000);
      expect(parsed.version).toBe('0.1.0');
      await app.close();
    },
  );

  it('returns 503 with db: down and no-store when DB query fails', async () => {
    const fixedTime = new Date('2026-07-01T10:20:30.000Z');
    const app = buildServer({
      config: makeConfig(),
      pool: failingPool,
      clock: new FixedClock(fixedTime, 0),
      version: '0.1.0',
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/health',
      cookies: { dv_session: 'active-browser-cookie' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toMatch(UUID_RE);

    const parsed = HealthResponse.parse(res.json());
    expect(parsed.status).toBe('degraded');
    expect(parsed.db).toBe('down');
    expect(parsed.serverTime).toBe(fixedTime.toISOString());
    await app.close();
  });

  it('echoes valid UUID x-request-id and replaces malformed x-request-id', async () => {
    const app = buildServer({
      config: makeConfig(),
      pool: failingPool,
      clock: new FixedClock(new Date('2026-07-01T10:20:30.000Z')),
      version: '0.1.0',
    });

    const clientReqId = randomUUID();
    const validRes = await app.inject({
      method: 'GET',
      url: '/api/x',
      headers: { 'x-request-id': clientReqId },
    });
    expect(validRes.statusCode).toBe(404);
    expect(validRes.headers['cache-control']).toBe('no-store');
    expect(validRes.headers['x-request-id']).toBe(clientReqId);
    const validBody = ErrorBody.parse(validRes.json());
    expect(validBody.code).toBe('NOT_FOUND');
    expect(validBody.requestId).toBe(clientReqId);

    const invalidRes = await app.inject({
      method: 'GET',
      url: '/api/x',
      headers: { 'x-request-id': 'not-a-valid-uuid\r\ninjected' },
    });
    expect(invalidRes.statusCode).toBe(404);
    const generatedId = String(invalidRes.headers['x-request-id']);
    expect(generatedId).toMatch(UUID_RE);
    expect(generatedId).not.toContain('not-a-valid-uuid');
    const invalidBody = ErrorBody.parse(invalidRes.json());
    expect(invalidBody.requestId).toBe(generatedId);

    await app.close();
  });

  it('serves SPA assets with immutable cache, index.html with no-cache, and keeps /api 404 as JSON', async () => {
    const webDir = await mkdtemp(path.join(os.tmpdir(), 'dropvault-web-'));
    tempDirs.push(webDir);
    await mkdir(path.join(webDir, 'assets'), { recursive: true });
    await writeFile(path.join(webDir, 'index.html'), '<!doctype html><div id="root"></div>');
    await writeFile(path.join(webDir, 'assets', 'app-abc123.js'), 'console.log("ok");');

    const app = buildServer({
      config: makeConfig({ WEB_DIST_DIR: webDir }),
      pool: failingPool,
      clock: new FixedClock(new Date('2026-07-01T10:20:30.000Z')),
      version: '0.1.0',
    });

    const assetRes = await app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(assetRes.statusCode).toBe(200);
    expect(assetRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');

    const rootRes = await app.inject({
      method: 'GET',
      url: '/',
      headers: { accept: 'text/html' },
    });
    expect(rootRes.statusCode).toBe(200);
    expect(rootRes.headers['cache-control']).toBe('no-cache');
    expect(rootRes.body).toContain('<div id="root">');

    const spaRouteRes = await app.inject({
      method: 'GET',
      url: '/drops/aether-rift',
      headers: { accept: 'text/html' },
    });
    expect(spaRouteRes.statusCode).toBe(200);
    expect(spaRouteRes.headers['cache-control']).toBe('no-cache');
    expect(spaRouteRes.body).toContain('<div id="root">');

    const giftSpaRes = await app.inject({
      method: 'GET',
      url: '/gift/some-token',
      headers: { accept: 'text/html' },
    });
    expect(giftSpaRes.statusCode).toBe(200);
    expect(giftSpaRes.headers['cache-control']).toBe('no-cache');
    expect(giftSpaRes.headers['referrer-policy']).toBe('no-referrer');
    expect(giftSpaRes.body).toContain('<div id="root">');

    const nonGiftPluralRes = await app.inject({
      method: 'GET',
      url: '/gifts',
      headers: { accept: 'text/html' },
    });
    expect(nonGiftPluralRes.statusCode).toBe(200);
    expect(nonGiftPluralRes.headers['referrer-policy']).toBeUndefined();

    const apiNotFound = await app.inject({
      method: 'GET',
      url: '/api/missing',
      headers: { accept: 'text/html' },
    });
    expect(apiNotFound.statusCode).toBe(404);
    expect(apiNotFound.headers['cache-control']).toBe('no-store');
    expect(ErrorBody.parse(apiNotFound.json()).code).toBe('NOT_FOUND');

    const apiQueryNotFound = await app.inject({
      method: 'GET',
      url: '/api?probe=1',
      headers: { accept: 'text/html' },
    });
    expect(apiQueryNotFound.statusCode).toBe(404);
    expect(apiQueryNotFound.headers['cache-control']).toBe('no-store');
    expect(ErrorBody.parse(apiQueryNotFound.json()).code).toBe('NOT_FOUND');

    const apiStatusSpa = await app.inject({
      method: 'GET',
      url: '/api-status',
      headers: { accept: 'text/html' },
      cookies: { dv_session: 'ignored-spa-cookie' },
    });
    expect(apiStatusSpa.statusCode).toBe(200);
    expect(apiStatusSpa.headers['cache-control']).toBe('no-cache');
    expect(apiStatusSpa.body).toContain('<div id="root">');

    const testMissing = await app.inject({
      method: 'GET',
      url: '/__test/missing',
      headers: { accept: 'text/html' },
    });
    expect(testMissing.statusCode).toBe(404);
    expect(testMissing.headers['cache-control']).toBe('no-store');
    expect(ErrorBody.parse(testMissing.json()).code).toBe('NOT_FOUND');

    const testQueryMissing = await app.inject({
      method: 'GET',
      url: '/__test?probe=1',
      headers: { accept: 'text/html' },
    });
    expect(testQueryMissing.statusCode).toBe(404);
    expect(testQueryMissing.headers['cache-control']).toBe('no-store');
    expect(ErrorBody.parse(testQueryMissing.json()).code).toBe('NOT_FOUND');

    const testingSpa = await app.inject({
      method: 'GET',
      url: '/__testing',
      headers: { accept: 'text/html' },
    });
    expect(testingSpa.statusCode).toBe(200);
    expect(testingSpa.headers['cache-control']).toBe('no-cache');
    expect(testingSpa.body).toContain('<div id="root">');

    // Non-HTML Accept on unknown non-/api route must return 404 JSON, not index.html
    const jsonAcceptNotFound = await app.inject({
      method: 'GET',
      url: '/drops/aether-rift',
      headers: { accept: 'application/json' },
    });
    expect(jsonAcceptNotFound.statusCode).toBe(404);
    expect(ErrorBody.parse(jsonAcceptNotFound.json()).code).toBe('NOT_FOUND');

    // Non-GET method on unknown non-/api route with HTML Accept must return 404 JSON, not index.html
    const postNotFound = await app.inject({
      method: 'POST',
      url: '/drops/aether-rift',
      headers: { accept: 'text/html' },
    });
    expect(postNotFound.statusCode).toBe(404);
    expect(ErrorBody.parse(postNotFound.json()).code).toBe('NOT_FOUND');

    await app.close();
  });

  it('redacts sensitive headers and password fields in pino logs', async () => {
    const chunks: string[] = [];
    const loggerStream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(String(chunk));
        cb();
      },
    });

    const emptyPool = {
      query: async () => ({ rows: [] }),
    } as unknown as pg.Pool;

    const app = buildServer({
      config: makeConfig({ LOG_LEVEL: 'info' }),
      pool: emptyPool,
      clock: new FixedClock(new Date('2026-07-01T10:20:30.000Z')),
      version: '0.1.0',
      loggerStream,
    });

    app.get('/api/log-probe', async (req) => {
      req.log.info(
        {
          req: { headers: req.headers },
          res: { headers: { 'set-cookie': ['dv_session=raw-set-cookie-000'] } },
          payload: { password: 'raw-secret-password-999' },
        },
        'probe log',
      );
      return { ok: true };
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/log-probe',
      headers: {
        authorization: 'Bearer raw-auth-token-123',
        cookie: 'dv_session=raw-cookie-token-456',
        referer: 'http://localhost:8080/gift/raw-referer-gift-token-321',
        'x-test-token': 'raw-test-token-789',
        'x-api-key': 'raw-provider-api-key-000',
      },
    });
    expect(res.statusCode).toBe(200);
    await app.close();

    const output = chunks.join('');
    expect(output).toContain('[Redacted]');
    expect(output).not.toContain('raw-auth-token-123');
    expect(output).not.toContain('raw-cookie-token-456');
    expect(output).not.toContain('raw-referer-gift-token-321');
    expect(output).not.toContain('raw-test-token-789');
    expect(output).not.toContain('raw-provider-api-key-000');
    expect(output).not.toContain('raw-secret-password-999');
    expect(output).not.toContain('raw-set-cookie-000');
  });

  it('omits req.headers on real HTTP access logs so Referer gift tokens and x-signature are never logged', async () => {
    const chunks: string[] = [];
    const loggerStream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(String(chunk));
        cb();
      },
    });

    const emptyPool = {
      query: async () => ({ rows: [] }),
    } as unknown as pg.Pool;

    const app = buildServer({
      config: makeConfig({ LOG_LEVEL: 'info' }),
      pool: emptyPool,
      clock: new FixedClock(new Date('2026-07-01T10:20:30.000Z')),
      version: '0.1.0',
      loggerStream,
    });

    const refererSecret = 'referer_secret_gift_token_987654321';
    const sigHeader = 't=1,v1=abc';
    const res = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: {
        referer: `http://localhost:8080/gift/${refererSecret}`,
        'x-signature': sigHeader,
      },
    });
    expect(res.statusCode).toBe(200);
    await app.close();

    const output = chunks.join('');
    expect(output).not.toContain(refererSecret);
    expect(output).not.toContain(sigHeader);

    const parsedLogs = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { req?: Record<string, unknown> });
    const reqLog = parsedLogs.find((entry) => entry.req !== undefined)?.req;
    expect(reqLog).toBeDefined();
    expect(reqLog?.method).toBe('GET');
    expect(reqLog?.url).toBe('/api/health');
    expect(reqLog?.remoteAddress).toBeDefined();
    expect(reqLog?.headers).toBeUndefined();
  });

  it('scrubs raw gift bearer tokens from HTTP access logs on /gift/:token', async () => {
    const chunks: string[] = [];
    const loggerStream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(String(chunk));
        cb();
      },
    });

    const emptyPool = {
      query: async () => ({ rows: [] }),
    } as unknown as pg.Pool;

    const app = buildServer({
      config: makeConfig({ LOG_LEVEL: 'info' }),
      pool: emptyPool,
      clock: new FixedClock(new Date('2026-07-01T10:20:30.000Z')),
      version: '0.1.0',
      loggerStream,
    });

    const rawGiftToken = 'super_secret_256bit_gift_token_value_12345';
    const encodedGiftToken = 'second_secret_256bit_gift_token_value_67890';
    await app.inject({
      method: 'GET',
      url: `/gift/${rawGiftToken}?ref=test`,
      headers: { accept: 'text/html' },
    });
    await app.inject({
      method: 'GET',
      url: `/login?next=%2Fgift%2F${encodedGiftToken}&from=redirect`,
      headers: { accept: 'text/html' },
    });
    await app.close();

    const output = chunks.join('');
    expect(output).toContain('/gift/[REDACTED]?ref=test');
    expect(output).toContain('/login?next=%2Fgift%2F[REDACTED]&from=redirect');
    expect(output).not.toContain(rawGiftToken);
    expect(output).not.toContain(encodedGiftToken);
  });
});
