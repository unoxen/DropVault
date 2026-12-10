import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  ErrorBody,
  ErrorCode,
  MockDeliveriesResponse,
  PaymentWebhookPayload,
  SimulatePaymentAsyncResponse,
  SimulatePaymentSyncResponse,
  buildWebhookSignaturePayload,
} from '@dropvault/shared';
import type { PaymentsMockConfig } from '../src/config.js';
import { WebhookDispatcher } from '../src/dispatcher.js';
import { buildServer } from '../src/http/server.js';
import { MockStore } from '../src/state.js';

const config: PaymentsMockConfig = {
  APP_ENV: 'local',
  PORT: 4000,
  PUBLIC_URL: 'http://localhost:4000',
  API_INTERNAL_URL: 'http://api.internal:3000',
  WEBHOOK_SECRET: 'webhook-secret-32-chars-minimum-123',
  PROVIDER_API_KEY: 'provider-key-32-chars-minimum-456',
  LOG_LEVEL: 'silent',
};

function verifySignatureHeader(header: string, rawBody: string, secret: string): boolean {
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header);
  if (!match) return false;
  const expected = createHmac('sha256', secret)
    .update(buildWebhookSignaturePayload(Number(match[1]), rawBody), 'utf8')
    .digest('hex');
  return expected === match[2];
}

describe('payments-mock /simulate and /deliveries', () => {
  it('rejects missing or wrong x-api-key on /simulate and /deliveries/:paymentId', async () => {
    const app = buildServer(config);
    try {
      const simRes = await app.inject({
        method: 'POST',
        url: '/simulate',
        payload: {
          paymentId: randomUUID(),
          amountCents: 500,
          script: [{ type: 'payment.succeeded' }],
        },
      });
      assert.equal(simRes.statusCode, 401);
      assert.equal(ErrorBody.parse(simRes.json()).code, ErrorCode.UNAUTHORIZED);

      const delivRes = await app.inject({
        method: 'GET',
        url: `/deliveries/${randomUUID()}`,
        headers: { 'x-api-key': 'bad-key' },
      });
      assert.equal(delivRes.statusCode, 401);
      assert.equal(ErrorBody.parse(delivRes.json()).code, ErrorCode.UNAUTHORIZED);

      const badUuidRes = await app.inject({
        method: 'GET',
        url: '/deliveries/not-a-uuid',
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
      });
      assert.equal(badUuidRes.statusCode, 400);
      assert.equal(ErrorBody.parse(badUuidRes.json()).code, ErrorCode.VALIDATION_FAILED);
    } finally {
      await app.close();
    }
  });

  it('executes sync script in order with valid HMAC signatures, propagates x-request-id, and records deliveries', async () => {
    const captured: Array<{ url: string; headers: Headers; rawBody: string }> = [];
    const fixedNow = Date.parse('2026-12-10T12:00:00.000Z');
    const fetchFn: typeof fetch = async (input, init) => {
      const rawBody = String(init?.body ?? '');
      captured.push({
        url: String(input),
        headers: new Headers(init?.headers),
        rawBody,
      });
      return new Response(JSON.stringify({ received: true, result: 'applied' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const app = buildServer(config, { fetchFn, nowMs: () => fixedNow });
    try {
      const paymentId = randomUUID();
      const requestId = randomUUID();

      const res = await app.inject({
        method: 'POST',
        url: '/simulate',
        headers: {
          'x-api-key': config.PROVIDER_API_KEY,
          'x-request-id': requestId,
        },
        payload: {
          paymentId,
          amountCents: 1999,
          mode: 'sync',
          script: [
            { type: 'payment.succeeded', eventId: 'evt_custom_1' },
            { type: 'payment.failed', eventId: 'evt_custom_2' },
          ],
        },
      });

      assert.equal(res.statusCode, 200);
      const parsed = SimulatePaymentSyncResponse.parse(res.json());
      assert.equal(parsed.paymentId, paymentId);
      assert.equal(parsed.deliveries.length, 2);
      assert.equal(captured.length, 2);

      assert.equal(captured[0]!.url, 'http://api.internal:3000/api/webhooks/payments');
      assert.equal(captured[0]!.headers.get('x-request-id'), requestId);
      assert.ok(
        verifySignatureHeader(
          captured[0]!.headers.get('x-signature') ?? '',
          captured[0]!.rawBody,
          config.WEBHOOK_SECRET,
        ),
      );

      const p0 = PaymentWebhookPayload.parse(JSON.parse(captured[0]!.rawBody));
      const p1 = PaymentWebhookPayload.parse(JSON.parse(captured[1]!.rawBody));
      assert.equal(p0.eventId, 'evt_custom_1');
      assert.equal(p0.type, 'payment.succeeded');
      assert.equal(p1.eventId, 'evt_custom_2');
      assert.equal(p1.type, 'payment.failed');

      const delivRes = await app.inject({
        method: 'GET',
        url: `/deliveries/${paymentId}`,
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
      });
      assert.equal(delivRes.statusCode, 200);
      const delivBody = MockDeliveriesResponse.parse(delivRes.json());
      assert.equal(delivBody.deliveries.length, 2);
      assert.equal(delivBody.deliveries[0]!.apiResult, 'applied');
      assert.equal(delivBody.deliveries[0]!.sentAt, '2026-12-10T12:00:00.000Z');
    } finally {
      await app.close();
    }
  });

  it('fires parallelGroup steps concurrently and waits for batch before running subsequent step', async () => {
    let inFlight = 0;
    let maxConcurrent = 0;
    let releaseFirstTwo!: () => void;
    const bothArrived = new Promise<void>((resolve) => {
      releaseFirstTwo = resolve;
    });
    const order: string[] = [];

    const fetchFn: typeof fetch = async (_input, init) => {
      const body = PaymentWebhookPayload.parse(JSON.parse(String(init?.body ?? '')));
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      order.push(`start:${body.eventId}`);

      if (body.eventId === 'evt_dup') {
        if (inFlight === 2) {
          releaseFirstTwo();
        }
        await bothArrived;
      }

      inFlight -= 1;
      order.push(`end:${body.eventId}`);
      return new Response(JSON.stringify({ received: true, result: 'applied' }), { status: 200 });
    };

    const app = buildServer(config, { fetchFn });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/simulate',
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
        payload: {
          paymentId: randomUUID(),
          amountCents: 1200,
          mode: 'sync',
          script: [
            { type: 'payment.succeeded', eventId: 'evt_dup', parallelGroup: 'g1' },
            { type: 'payment.succeeded', eventId: 'evt_dup', parallelGroup: 'g1' },
            { type: 'payment.failed', eventId: 'evt_after' },
          ],
        },
      });

      assert.equal(res.statusCode, 200);
      const parsed = SimulatePaymentSyncResponse.parse(res.json());
      assert.equal(parsed.deliveries.length, 3);
      assert.equal(maxConcurrent, 2, 'parallelGroup steps must overlap in flight');

      const afterStartIdx = order.indexOf('start:evt_after');
      const lastDupEndIdx = order.lastIndexOf('end:evt_dup');
      assert.ok(
        afterStartIdx > lastDupEndIdx,
        `expected evt_after to start after parallel batch ended, got ${JSON.stringify(order)}`,
      );
    } finally {
      await app.close();
    }
  });

  it('handles tamperSignature, non-JSON HTTP errors, and network errors cleanly', async () => {
    let call = 0;
    const fetchFn: typeof fetch = async (_input, init) => {
      call += 1;
      const sig = new Headers(init?.headers).get('x-signature') ?? '';
      const rawBody = String(init?.body ?? '');

      if (call === 1) {
        assert.match(sig, /^t=\d+,v1=[0-9a-f]{64}$/);
        assert.equal(verifySignatureHeader(sig, rawBody, config.WEBHOOK_SECRET), false);
        return new Response(
          JSON.stringify({ code: 'UNAUTHORIZED', message: 'Invalid signature', requestId: 'r1' }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        );
      }
      if (call === 2) {
        return new Response('Bad Gateway', { status: 502 });
      }
      if (call === 3) {
        return new Response('null', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error('connect ECONNREFUSED');
    };

    const app = buildServer(config, { fetchFn });
    try {
      const paymentId = randomUUID();
      const res = await app.inject({
        method: 'POST',
        url: '/simulate',
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
        payload: {
          paymentId,
          amountCents: 999,
          mode: 'sync',
          script: [
            { type: 'payment.succeeded', tamperSignature: true },
            { type: 'payment.succeeded' },
            { type: 'payment.succeeded' },
            { type: 'payment.failed' },
          ],
        },
      });

      assert.equal(res.statusCode, 200);
      const body = SimulatePaymentSyncResponse.parse(res.json());
      assert.equal(body.deliveries[0]!.tampered, true);
      assert.equal(body.deliveries[0]!.httpStatus, 401);
      assert.equal(body.deliveries[0]!.apiResult, 'UNAUTHORIZED');
      assert.equal(body.deliveries[0]!.error, null);

      assert.equal(body.deliveries[1]!.httpStatus, 502);
      assert.equal(body.deliveries[1]!.apiResult, null);
      assert.equal(body.deliveries[1]!.error, null);

      assert.equal(body.deliveries[2]!.httpStatus, 200);
      assert.equal(body.deliveries[2]!.apiResult, null);
      assert.equal(body.deliveries[2]!.error, null);

      assert.equal(body.deliveries[3]!.httpStatus, null);
      assert.equal(body.deliveries[3]!.apiResult, null);
      assert.match(body.deliveries[3]!.error ?? '', /ECONNREFUSED/);
    } finally {
      await app.close();
    }
  });

  it('delivers mode=async script in background when open and isolates deliveries per paymentId', async () => {
    let resolveDone!: () => void;
    const delivered = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const observedReqIds: string[] = [];

    const fetchFn: typeof fetch = async (_input, init) => {
      observedReqIds.push(new Headers(init?.headers).get('x-request-id') ?? '');
      queueMicrotask(() => resolveDone());
      return new Response(JSON.stringify({ received: true, result: 'applied' }), { status: 200 });
    };

    const app = buildServer(config, { fetchFn });
    try {
      const paymentA = randomUUID();
      const paymentB = randomUUID();

      const res = await app.inject({
        method: 'POST',
        url: '/simulate',
        headers: {
          'x-api-key': config.PROVIDER_API_KEY,
          'x-request-id': 'not-a-uuid',
        },
        payload: {
          paymentId: paymentA,
          amountCents: 1500,
          mode: 'async',
          script: [{ type: 'payment.succeeded', delayMs: 25 }],
        },
      });
      assert.equal(res.statusCode, 202);
      const generatedReqId = String(res.headers['x-request-id']);
      assert.match(
        generatedReqId,
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );

      await delivered;
      let deliveriesA: MockDeliveriesResponse['deliveries'] = [];
      for (let i = 0; i < 50; i += 1) {
        const dRes = await app.inject({
          method: 'GET',
          url: `/deliveries/${paymentA}`,
          headers: { 'x-api-key': config.PROVIDER_API_KEY },
        });
        const body = MockDeliveriesResponse.parse(dRes.json());
        if (body.deliveries.length === 1) {
          deliveriesA = body.deliveries;
          break;
        }
        await new Promise((r) => setTimeout(r, 5));
      }

      assert.equal(deliveriesA.length, 1);
      assert.equal(deliveriesA[0]!.requestId, generatedReqId);
      assert.equal(observedReqIds[0], generatedReqId);

      // Deliveries for an unrelated paymentId must remain empty.
      const otherRes = await app.inject({
        method: 'GET',
        url: `/deliveries/${paymentB}`,
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
      });
      assert.equal(otherRes.statusCode, 200);
      assert.deepEqual(MockDeliveriesResponse.parse(otherRes.json()).deliveries, []);
    } finally {
      await app.close();
    }
  });

  it('returns 202 immediately on mode=async and cancels pending timers cleanly on app.close()', async () => {
    let calls = 0;
    const fetchFn: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ received: true, result: 'applied' }), { status: 200 });
    };

    const app = buildServer(config, { fetchFn });
    const res = await app.inject({
      method: 'POST',
      url: '/simulate',
      headers: { 'x-api-key': config.PROVIDER_API_KEY },
      payload: {
        paymentId: randomUUID(),
        amountCents: 1500,
        mode: 'async',
        script: [{ type: 'payment.succeeded', delayMs: 5000 }],
      },
    });

    assert.equal(res.statusCode, 202);
    const body = SimulatePaymentAsyncResponse.parse(res.json());
    assert.equal(body.mode, 'async');
    assert.equal(body.scheduledCount, 1);
    assert.equal(calls, 0);

    // Must resolve immediately by cancelling the 5000ms timer without sending fetch.
    const start = performance.now();
    await app.close();
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 500, `expected immediate close, took ${elapsed}ms`);
    assert.equal(calls, 0);
  });

  it('runs adjacent distinct parallelGroups and non-consecutive same parallelGroups sequentially', async () => {
    const events: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchFn: typeof fetch = async (_input, init) => {
      const body = PaymentWebhookPayload.parse(JSON.parse(String(init?.body ?? '')));
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push(`start:${body.eventId}`);
      await new Promise((r) => setImmediate(r));
      events.push(`end:${body.eventId}`);
      inFlight -= 1;
      return new Response(JSON.stringify({ received: true, result: 'applied' }), { status: 200 });
    };

    const app = buildServer(config, { fetchFn });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/simulate',
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
        payload: {
          paymentId: randomUUID(),
          amountCents: 1200,
          mode: 'sync',
          script: [
            { type: 'payment.succeeded', eventId: 'e1', parallelGroup: 'g1' },
            { type: 'payment.succeeded', eventId: 'e2', parallelGroup: 'g2' },
            { type: 'payment.succeeded', eventId: 'e3', parallelGroup: 'g1' },
          ],
        },
      });
      assert.equal(res.statusCode, 200);
      assert.equal(maxInFlight, 1);
      assert.deepEqual(events, ['start:e1', 'end:e1', 'start:e2', 'end:e2', 'start:e3', 'end:e3']);
    } finally {
      await app.close();
    }
  });

  it('masks unexpected errors as 500 INTERNAL ErrorBody without leaking details', async () => {
    const app = buildServer(config);
    app.get('/boom-probe', async () => {
      throw new Error('sensitive internal failure detail');
    });
    try {
      const res = await app.inject({ method: 'GET', url: '/boom-probe' });
      assert.equal(res.statusCode, 500);
      assert.equal(res.headers['cache-control'], 'no-store');
      const body = ErrorBody.parse(res.json());
      assert.equal(body.code, ErrorCode.INTERNAL);
      assert.equal(body.requestId, res.headers['x-request-id']);
      assert.ok(!body.message.includes('sensitive internal failure detail'));
    } finally {
      await app.close();
    }
  });

  it('validates /simulate script length, delayMs bounds, and returns 404 ErrorBody for unknown routes', async () => {
    const app = buildServer(config);
    try {
      const emptyScript = await app.inject({
        method: 'POST',
        url: '/simulate',
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
        payload: { paymentId: randomUUID(), amountCents: 100, script: [] },
      });
      assert.equal(emptyScript.statusCode, 400);
      assert.equal(ErrorBody.parse(emptyScript.json()).code, ErrorCode.VALIDATION_FAILED);

      const tooManySteps = await app.inject({
        method: 'POST',
        url: '/simulate',
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
        payload: {
          paymentId: randomUUID(),
          amountCents: 100,
          script: Array.from({ length: 21 }, () => ({ type: 'payment.succeeded' })),
        },
      });
      assert.equal(tooManySteps.statusCode, 400);
      assert.equal(ErrorBody.parse(tooManySteps.json()).code, ErrorCode.VALIDATION_FAILED);

      const delayTooHigh = await app.inject({
        method: 'POST',
        url: '/simulate',
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
        payload: {
          paymentId: randomUUID(),
          amountCents: 100,
          script: [{ type: 'payment.succeeded', delayMs: 30_001 }],
        },
      });
      assert.equal(delayTooHigh.statusCode, 400);
      assert.equal(ErrorBody.parse(delayTooHigh.json()).code, ErrorCode.VALIDATION_FAILED);

      const notFound = await app.inject({ method: 'GET', url: '/unknown-route' });
      assert.equal(notFound.statusCode, 404);
      assert.equal(notFound.headers['cache-control'], 'no-store');
      assert.equal(ErrorBody.parse(notFound.json()).code, ErrorCode.NOT_FOUND);
    } finally {
      await app.close();
    }
  });

  it('evicts oldest delivery records when store capacity is exceeded', () => {
    const store = new MockStore({ maxDeliveries: 2 });
    const p1 = randomUUID();
    const p2 = randomUUID();

    store.addDelivery({
      id: randomUUID(),
      paymentId: p1,
      eventId: 'e1',
      type: 'payment.succeeded',
      tampered: false,
      requestId: randomUUID(),
      sentAt: '2026-12-10T00:00:00.000Z',
      durationMs: 1,
      httpStatus: 200,
      apiResult: 'applied',
      error: null,
    });
    store.addDelivery({
      id: randomUUID(),
      paymentId: p2,
      eventId: 'e2',
      type: 'payment.succeeded',
      tampered: false,
      requestId: randomUUID(),
      sentAt: '2026-12-10T00:00:01.000Z',
      durationMs: 1,
      httpStatus: 200,
      apiResult: 'applied',
      error: null,
    });
    store.addDelivery({
      id: randomUUID(),
      paymentId: p2,
      eventId: 'e3',
      type: 'payment.failed',
      tampered: false,
      requestId: randomUUID(),
      sentAt: '2026-12-10T00:00:02.000Z',
      durationMs: 1,
      httpStatus: 200,
      apiResult: 'ignored_stale',
      error: null,
    });

    assert.equal(store.getDeliveries(p1).length, 0);
    assert.deepEqual(
      store.getDeliveries(p2).map((d) => d.eventId),
      ['e2', 'e3'],
    );
  });

  it('aborts actively in-flight async fetch on app.close() promptly and skips remaining steps', async () => {
    let fetchCalls = 0;
    let observedSignal: AbortSignal | undefined;
    let fetchStartedResolve!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      fetchStartedResolve = resolve;
    });

    const fetchFn: typeof fetch = (_input, init) => {
      fetchCalls += 1;
      observedSignal = init?.signal ?? undefined;
      fetchStartedResolve();
      return new Promise<Response>((_resolve, reject) => {
        if (observedSignal?.aborted) {
          reject(observedSignal.reason ?? new Error('aborted'));
          return;
        }
        observedSignal?.addEventListener(
          'abort',
          () => {
            reject(observedSignal?.reason ?? new Error('aborted'));
          },
          { once: true },
        );
      });
    };

    const app = buildServer(config, { fetchFn });
    const paymentId = randomUUID();
    const res = await app.inject({
      method: 'POST',
      url: '/simulate',
      headers: { 'x-api-key': config.PROVIDER_API_KEY },
      payload: {
        paymentId,
        amountCents: 1500,
        mode: 'async',
        script: [{ type: 'payment.succeeded' }, { type: 'payment.failed' }],
      },
    });
    assert.equal(res.statusCode, 202);

    await fetchStarted;
    assert.equal(fetchCalls, 1);
    assert.equal(observedSignal?.aborted, false);

    const startMs = performance.now();
    await app.close();
    const elapsedMs = performance.now() - startMs;

    assert.ok(elapsedMs < 500, `expected immediate close, took ${elapsedMs}ms`);
    assert.equal(observedSignal?.aborted, true);
    assert.equal(fetchCalls, 1);
  });

  it('does not record a bogus delivery in store when in-flight async fetch is aborted by close()', async () => {
    const store = new MockStore();
    const logger = {
      infoCalls: [] as unknown[],
      warnCalls: [] as unknown[],
      errorCalls: [] as unknown[],
      info(obj: Record<string, unknown>, msg: string) {
        this.infoCalls.push({ obj, msg });
      },
      warn(obj: Record<string, unknown>, msg: string) {
        this.warnCalls.push({ obj, msg });
      },
      error(obj: Record<string, unknown>, msg: string) {
        this.errorCalls.push({ obj, msg });
      },
    };

    let fetchStartedResolve!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      fetchStartedResolve = resolve;
    });

    const dispatcher = new WebhookDispatcher({
      config,
      store,
      logger,
      fetchFn: (_input, init) => {
        fetchStartedResolve();
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason ?? new Error('aborted')),
            { once: true },
          );
        });
      },
    });

    const paymentId = randomUUID();
    dispatcher.runScriptAsync({
      paymentId,
      amountCents: 2000,
      requestId: randomUUID(),
      script: [
        { type: 'payment.succeeded', delayMs: 0, tamperSignature: false },
        { type: 'payment.failed', delayMs: 0, tamperSignature: false },
      ],
    });

    await fetchStarted;
    const startMs = performance.now();
    await dispatcher.close();
    const elapsedMs = performance.now() - startMs;

    assert.ok(elapsedMs < 500, `expected immediate close, took ${elapsedMs}ms`);
    assert.deepEqual(store.getDeliveries(paymentId), []);
    assert.equal(logger.infoCalls.length, 0);
    assert.equal(logger.errorCalls.length, 0);
  });
});
