import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { describe, it } from 'node:test';
import type { PaymentsMockConfig } from '../src/config.js';
import { buildServer } from '../src/http/server.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const config: PaymentsMockConfig = {
  APP_ENV: 'local',
  PORT: 4000,
  PUBLIC_URL: 'http://localhost:4000',
  API_INTERNAL_URL: 'http://localhost:3000',
  WEBHOOK_SECRET: 'a'.repeat(32),
  PROVIDER_API_KEY: 'b'.repeat(32),
  LOG_LEVEL: 'silent',
};

describe('payments-mock HTTP server', () => {
  it('returns 200 ok on /health and echoes valid UUID x-request-id', async () => {
    const app = buildServer(config);
    try {
      const reqId = randomUUID();
      const res = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { 'x-request-id': reqId },
      });
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json(), { status: 'ok' });
      assert.equal(res.headers['x-request-id'], reqId);
    } finally {
      await app.close();
    }
  });

  it('replaces non-UUID x-request-id with a generated UUID', async () => {
    const app = buildServer(config);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { 'x-request-id': 'invalid-header-value' },
      });
      assert.equal(res.statusCode, 200);
      const headerId = String(res.headers['x-request-id']);
      assert.match(headerId, UUID_RE);
      assert.notEqual(headerId, 'invalid-header-value');
    } finally {
      await app.close();
    }
  });

  it('redacts sensitive headers and password fields in pino logs', async () => {
    const chunks: string[] = [];
    const loggerStream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(String(chunk));
        cb();
      },
    });

    const app = buildServer({ ...config, LOG_LEVEL: 'info' }, { loggerStream });
    app.get('/log-probe', async (req) => {
      req.log.info(
        { req: { headers: req.headers }, payload: { password: 'mock-secret-password-999' } },
        'mock probe',
      );
      return { ok: true };
    });

    try {
      const res = await app.inject({
        method: 'GET',
        url: '/log-probe',
        headers: {
          authorization: 'Bearer mock-auth-123',
          cookie: 'mock_session=mock-cookie-456',
          'x-test-token': 'mock-test-token-789',
        },
      });
      assert.equal(res.statusCode, 200);
    } finally {
      await app.close();
    }

    const output = chunks.join('');
    assert.ok(output.includes('[Redacted]'));
    assert.ok(!output.includes('mock-auth-123'));
    assert.ok(!output.includes('mock-cookie-456'));
    assert.ok(!output.includes('mock-test-token-789'));
    assert.ok(!output.includes('mock-secret-password-999'));
  });
});
