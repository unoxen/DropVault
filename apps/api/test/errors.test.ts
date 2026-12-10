import { Writable } from 'node:stream';
import { ErrorBody, ErrorCode } from '@dropvault/shared';
import type pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { SystemClock } from '../src/clock.js';
import type { AppConfig } from '../src/config.js';
import { AppError } from '../src/http/errors.js';
import { buildServer } from '../src/http/server.js';

function makeConfig(): AppConfig {
  return {
    APP_ENV: 'local',
    PORT: 3000,
    DATABASE_URL: 'postgres://dropvault:placeholder@127.0.0.1:5432/dropvault',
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
  };
}

const dummyPool = {
  query: async () => ({ rows: [] }),
} as unknown as pg.Pool;

describe('HTTP error handler contract', () => {
  const apps: Array<ReturnType<typeof buildServer>> = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((a) => a.close().catch(() => {})));
  });

  function createApp() {
    const app = buildServer({
      config: makeConfig(),
      pool: dummyPool,
      clock: new SystemClock(),
      version: '0.1.0',
    });
    apps.push(app);
    return app;
  }

  it.each([
    [
      'pg lock timeout (55P03)',
      Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' }),
    ],
    [
      'pg statement timeout (57014)',
      Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }),
    ],
    ['pg pool connect timeout', new Error('timeout exceeded when trying to connect')],
    [
      'pg connection terminated timeout',
      new Error('Connection terminated due to connection timeout'),
    ],
  ])('maps %s to 503 SERVER_BUSY with Retry-After: 1', async (_label, thrown) => {
    const app = createApp();
    app.get('/api/busy', async () => {
      throw thrown;
    });

    const res = await app.inject({ method: 'GET', url: '/api/busy' });
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('1');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBeTruthy();

    const parsed = ErrorBody.parse(res.json());
    expect(parsed.code).toBe(ErrorCode.SERVER_BUSY);
    expect(parsed.requestId).toBe(res.headers['x-request-id']);
  });

  it('maps ZodError to 400 VALIDATION_FAILED', async () => {
    const app = createApp();
    const BodySchema = z.object({ quantity: z.number().int().positive() });
    app.post('/api/validate', async (req) => {
      BodySchema.parse(req.body);
      return { ok: true };
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/validate',
      payload: { quantity: 0 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.headers['cache-control']).toBe('no-store');

    const parsed = ErrorBody.parse(res.json());
    expect(parsed.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(parsed.requestId).toBe(res.headers['x-request-id']);
  });

  it('maps Fastify JSON schema validation error to 400 VALIDATION_FAILED', async () => {
    const app = createApp();
    app.post(
      '/api/schema-validate',
      {
        schema: {
          body: {
            type: 'object',
            required: ['offerId'],
            properties: { offerId: { type: 'string' } },
          },
        },
      },
      async () => ({ ok: true }),
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/schema-validate',
      payload: {},
    });
    expect(res.statusCode).toBe(400);
    const parsed = ErrorBody.parse(res.json());
    expect(parsed.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('maps unexpected errors to 500 INTERNAL without leaking internal message or stack', async () => {
    const app = createApp();
    app.get('/api/crash', async () => {
      throw new Error('secret internal db detail 12345');
    });

    const res = await app.inject({ method: 'GET', url: '/api/crash' });
    expect(res.statusCode).toBe(500);
    expect(res.headers['cache-control']).toBe('no-store');

    const rawBody = res.body;
    expect(rawBody).not.toContain('secret internal db detail');
    expect(rawBody).not.toContain('at ');

    const parsed = ErrorBody.parse(res.json());
    expect(parsed.code).toBe(ErrorCode.INTERNAL);
    expect(parsed.message).toBe('Internal server error');
    expect(parsed.requestId).toBe(res.headers['x-request-id']);
  });

  it('maps AppError to its configured statusCode, code, and message', async () => {
    const app = createApp();
    app.get('/api/forbidden-probe', async () => {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Insufficient permissions');
    });

    const res = await app.inject({ method: 'GET', url: '/api/forbidden-probe' });
    expect(res.statusCode).toBe(403);
    expect(res.headers['cache-control']).toBe('no-store');

    const parsed = ErrorBody.parse(res.json());
    expect(parsed.code).toBe(ErrorCode.FORBIDDEN);
    expect(parsed.message).toBe('Insufficient permissions');
    expect(parsed.requestId).toBe(res.headers['x-request-id']);
  });

  it('maps Fastify 4xx parse/content-type errors to VALIDATION_FAILED with no-store and without error logs', async () => {
    const logChunks: string[] = [];
    const loggerStream = new Writable({
      write(chunk, _enc, cb) {
        logChunks.push(String(chunk));
        cb();
      },
    });
    const app = buildServer({
      config: { ...makeConfig(), LOG_LEVEL: 'error' },
      pool: dummyPool,
      clock: new SystemClock(),
      version: '0.1.0',
      loggerStream,
    });
    apps.push(app);

    app.post('/api/json-target', async () => ({ ok: true }));
    app.post('/api/zod-json-target', async (req) => {
      z.object({ ok: z.boolean() }).parse(req.body);
      return { ok: true };
    });
    app.post('/api/small-body', { bodyLimit: 16 }, async () => ({ ok: true }));

    const malformedRes = await app.inject({
      method: 'POST',
      url: '/api/json-target',
      headers: { 'content-type': 'application/json' },
      payload: '{bad',
    });
    expect(malformedRes.statusCode).toBe(400);
    expect(malformedRes.headers['cache-control']).toBe('no-store');
    const malformedBody = ErrorBody.parse(malformedRes.json());
    expect(malformedBody.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(malformedBody.requestId).toBe(malformedRes.headers['x-request-id']);

    const emptyRes = await app.inject({
      method: 'POST',
      url: '/api/json-target',
      headers: { 'content-type': 'application/json' },
      payload: '',
    });
    expect(emptyRes.statusCode).toBe(400);
    expect(emptyRes.headers['cache-control']).toBe('no-store');
    const emptyBody = ErrorBody.parse(emptyRes.json());
    expect(emptyBody.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(emptyBody.requestId).toBe(emptyRes.headers['x-request-id']);

    const unsupportedRes = await app.inject({
      method: 'POST',
      url: '/api/json-target',
      headers: { 'content-type': 'application/xml' },
      payload: '<hello/>',
    });
    expect(unsupportedRes.statusCode).toBe(415);
    expect(unsupportedRes.headers['cache-control']).toBe('no-store');
    const unsupportedBody = ErrorBody.parse(unsupportedRes.json());
    expect(unsupportedBody.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(unsupportedBody.requestId).toBe(unsupportedRes.headers['x-request-id']);

    const tooLargeRes = await app.inject({
      method: 'POST',
      url: '/api/small-body',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ data: 'x'.repeat(64) }),
    });
    expect(tooLargeRes.statusCode).toBe(413);
    expect(tooLargeRes.headers['cache-control']).toBe('no-store');
    const tooLargeBody = ErrorBody.parse(tooLargeRes.json());
    expect(tooLargeBody.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(tooLargeBody.requestId).toBe(tooLargeRes.headers['x-request-id']);

    const textPlainRes = await app.inject({
      method: 'POST',
      url: '/api/zod-json-target',
      headers: { 'content-type': 'text/plain' },
      payload: 'hello',
    });
    expect(textPlainRes.statusCode).toBe(400);
    expect(textPlainRes.headers['cache-control']).toBe('no-store');
    expect(ErrorBody.parse(textPlainRes.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

    expect(logChunks.join('')).toBe('');
  });

  it('returns Cache-Control: no-store (never public, max-age=300) when GET /api/games fails', async () => {
    const busyPool = {
      query: async () => {
        throw Object.assign(new Error('lock timeout'), { code: '55P03' });
      },
    } as unknown as pg.Pool;
    const busyApp = buildServer({
      config: makeConfig(),
      pool: busyPool,
      clock: new SystemClock(),
      version: '0.1.0',
    });
    apps.push(busyApp);

    const busyRes = await busyApp.inject({ method: 'GET', url: '/api/games' });
    expect(busyRes.statusCode).toBe(503);
    expect(busyRes.headers['retry-after']).toBe('1');
    expect(busyRes.headers['cache-control']).toBe('no-store');
    expect(ErrorBody.parse(busyRes.json()).code).toBe(ErrorCode.SERVER_BUSY);

    const failingPool = {
      query: async () => {
        throw new Error('unexpected db failure');
      },
    } as unknown as pg.Pool;
    const errApp = buildServer({
      config: makeConfig(),
      pool: failingPool,
      clock: new SystemClock(),
      version: '0.1.0',
    });
    apps.push(errApp);

    const errRes = await errApp.inject({ method: 'GET', url: '/api/games' });
    expect(errRes.statusCode).toBe(500);
    expect(errRes.headers['cache-control']).toBe('no-store');
    expect(ErrorBody.parse(errRes.json()).code).toBe(ErrorCode.INTERNAL);
  });

  it('overwrites pre-set cacheable Cache-Control headers with no-store on any error', async () => {
    const app = createApp();
    app.get('/api/pre-cached-fail', async (_req, reply) => {
      reply.header('Cache-Control', 'public, max-age=300');
      throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Bad input after header');
    });

    const res = await app.inject({ method: 'GET', url: '/api/pre-cached-fail' });
    expect(res.statusCode).toBe(400);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(ErrorBody.parse(res.json()).code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('maps Fastify 404 statusCode errors to ErrorCode.NOT_FOUND', async () => {
    const app = createApp();
    app.get('/api/thrown-404', async () => {
      throw Object.assign(new Error('Missing resource'), { statusCode: 404 });
    });

    const res = await app.inject({ method: 'GET', url: '/api/thrown-404' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(ErrorBody.parse(res.json()).code).toBe(ErrorCode.NOT_FOUND);
  });
});
