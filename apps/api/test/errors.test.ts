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
});
