import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { describe, it } from 'node:test';
import { ErrorBody, ErrorCode, ProviderRefundResponse } from '@dropvault/shared';
import type { PaymentsMockConfig } from '../src/config.js';
import { buildServer } from '../src/http/server.js';
import { MockStore } from '../src/state.js';

const config: PaymentsMockConfig = {
  APP_ENV: 'local',
  PORT: 4000,
  PUBLIC_URL: 'http://localhost:4000',
  API_INTERNAL_URL: 'http://localhost:3000',
  WEBHOOK_SECRET: 'a'.repeat(32),
  PROVIDER_API_KEY: 'b'.repeat(32),
  LOG_LEVEL: 'silent',
};

describe('payments-mock POST /refunds', () => {
  it('requires valid x-api-key and returns ErrorBody 401 on missing or wrong key', async () => {
    const app = buildServer(config);
    try {
      const missingRes = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: { 'idempotency-key': randomUUID() },
        payload: { paymentId: randomUUID(), amountCents: 1000 },
      });
      assert.equal(missingRes.statusCode, 401);
      const missingBody = ErrorBody.parse(missingRes.json());
      assert.equal(missingBody.code, ErrorCode.UNAUTHORIZED);
      assert.equal(missingBody.requestId, missingRes.headers['x-request-id']);

      const wrongRes = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: {
          'x-api-key': 'wrong-key-00000000000000000000000',
          'idempotency-key': randomUUID(),
        },
        payload: { paymentId: randomUUID(), amountCents: 1000 },
      });
      assert.equal(wrongRes.statusCode, 401);
      assert.equal(ErrorBody.parse(wrongRes.json()).code, ErrorCode.UNAUTHORIZED);

      const arrayKeyRes = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: {
          'x-api-key': [config.PROVIDER_API_KEY, config.PROVIDER_API_KEY],
          'idempotency-key': randomUUID(),
        },
        payload: { paymentId: randomUUID(), amountCents: 1000 },
      });
      assert.equal(arrayKeyRes.statusCode, 401);
      assert.equal(ErrorBody.parse(arrayKeyRes.json()).code, ErrorCode.UNAUTHORIZED);
    } finally {
      await app.close();
    }
  });

  it('validates idempotency-key header and request payload', async () => {
    const app = buildServer(config);
    try {
      const noIdem = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
        payload: { paymentId: randomUUID(), amountCents: 1000 },
      });
      assert.equal(noIdem.statusCode, 400);
      assert.equal(ErrorBody.parse(noIdem.json()).code, ErrorCode.VALIDATION_FAILED);

      const blankIdem = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: { 'x-api-key': config.PROVIDER_API_KEY, 'idempotency-key': '   ' },
        payload: { paymentId: randomUUID(), amountCents: 1000 },
      });
      assert.equal(blankIdem.statusCode, 400);
      assert.equal(ErrorBody.parse(blankIdem.json()).code, ErrorCode.VALIDATION_FAILED);

      const badBody = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: { 'x-api-key': config.PROVIDER_API_KEY, 'idempotency-key': randomUUID() },
        payload: { paymentId: 'not-a-uuid', amountCents: 0 },
      });
      assert.equal(badBody.statusCode, 400);
      assert.equal(ErrorBody.parse(badBody.json()).code, ErrorCode.VALIDATION_FAILED);

      const longIdem = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: { 'x-api-key': config.PROVIDER_API_KEY, 'idempotency-key': 'k'.repeat(129) },
        payload: { paymentId: randomUUID(), amountCents: 1000 },
      });
      assert.equal(longIdem.statusCode, 400);
      assert.equal(ErrorBody.parse(longIdem.json()).code, ErrorCode.VALIDATION_FAILED);

      const badJson = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: {
          'x-api-key': config.PROVIDER_API_KEY,
          'idempotency-key': randomUUID(),
          'content-type': 'application/json',
        },
        payload: '{not-valid-json',
      });
      assert.equal(badJson.statusCode, 400);
      assert.equal(ErrorBody.parse(badJson.json()).code, ErrorCode.VALIDATION_FAILED);
    } finally {
      await app.close();
    }
  });

  it('creates refund (201), replays identical idempotency key (200), and rejects mismatch (409)', async () => {
    const app = buildServer(config);
    try {
      const idemKey = randomUUID();
      const paymentId = randomUUID();

      const first = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: { 'x-api-key': config.PROVIDER_API_KEY, 'idempotency-key': idemKey },
        payload: { paymentId, amountCents: 2500 },
      });
      assert.equal(first.statusCode, 201);
      assert.equal(first.headers['cache-control'], 'no-store');
      const firstBody = ProviderRefundResponse.parse(first.json());
      assert.match(firstBody.refundRef, /^rfnd_/);
      assert.equal(firstBody.status, 'refunded');

      const replay = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: { 'x-api-key': config.PROVIDER_API_KEY, 'idempotency-key': idemKey },
        payload: { paymentId, amountCents: 2500 },
      });
      assert.equal(replay.statusCode, 200);
      const replayBody = ProviderRefundResponse.parse(replay.json());
      assert.equal(replayBody.refundRef, firstBody.refundRef);

      const diffAmount = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: { 'x-api-key': config.PROVIDER_API_KEY, 'idempotency-key': idemKey },
        payload: { paymentId, amountCents: 2600 },
      });
      assert.equal(diffAmount.statusCode, 409);
      assert.equal(ErrorBody.parse(diffAmount.json()).code, ErrorCode.CONFLICT);

      const diffPayment = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: { 'x-api-key': config.PROVIDER_API_KEY, 'idempotency-key': idemKey },
        payload: { paymentId: randomUUID(), amountCents: 2500 },
      });
      assert.equal(diffPayment.statusCode, 409);
      assert.equal(ErrorBody.parse(diffPayment.json()).code, ErrorCode.CONFLICT);
    } finally {
      await app.close();
    }
  });

  it('handles concurrent duplicate POST /refunds with exactly one 201 and identical refundRef', async () => {
    const app = buildServer(config);
    try {
      const idemKey = randomUUID();
      const paymentId = randomUUID();
      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          app.inject({
            method: 'POST',
            url: '/refunds',
            headers: { 'x-api-key': config.PROVIDER_API_KEY, 'idempotency-key': idemKey },
            payload: { paymentId, amountCents: 4200 },
          }),
        ),
      );

      const statuses = responses.map((r) => r.statusCode).sort((a, b) => a - b);
      assert.deepEqual(statuses, [200, 200, 200, 200, 201]);

      const refs = new Set(responses.map((r) => ProviderRefundResponse.parse(r.json()).refundRef));
      assert.equal(refs.size, 1);
    } finally {
      await app.close();
    }
  });

  it('never leaks x-api-key header in pino logs during POST /refunds', async () => {
    const chunks: string[] = [];
    const loggerStream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(String(chunk));
        cb();
      },
    });
    const secretApiKey = 'super-secret-provider-api-key-12345';
    const app = buildServer(
      { ...config, LOG_LEVEL: 'info', PROVIDER_API_KEY: secretApiKey },
      { loggerStream },
    );

    try {
      const res = await app.inject({
        method: 'POST',
        url: '/refunds',
        headers: {
          'x-api-key': secretApiKey,
          'idempotency-key': randomUUID(),
        },
        payload: { paymentId: randomUUID(), amountCents: 1500 },
      });
      assert.equal(res.statusCode, 201);
    } finally {
      await app.close();
    }

    const logText = chunks.join('');
    assert.ok(logText.includes('provider.refund_created'));
    assert.ok(!logText.includes(secretApiKey));
  });

  it('evicts oldest refund entries when store capacity is exceeded', () => {
    const store = new MockStore({ maxRefunds: 2 });
    const p1 = randomUUID();
    const p2 = randomUUID();
    const p3 = randomUUID();

    const r1 = store.createOrGetRefund({ idempotencyKey: 'k1', paymentId: p1, amountCents: 100 });
    store.createOrGetRefund({ idempotencyKey: 'k2', paymentId: p2, amountCents: 200 });
    store.createOrGetRefund({ idempotencyKey: 'k3', paymentId: p3, amountCents: 300 });

    assert.equal(r1.status, 'created');
    // k1 was evicted when k3 was inserted, so reusing k1 creates a new refund rather than conflicting.
    const r1Reused = store.createOrGetRefund({
      idempotencyKey: 'k1',
      paymentId: p3,
      amountCents: 999,
    });
    assert.equal(r1Reused.status, 'created');
  });
});
