import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  MockDeliveriesResponse,
  PaymentWebhookPayload,
  buildCheckoutPayUrlCanonical,
  buildWebhookSignaturePayload,
} from '@dropvault/shared';
import type { PaymentsMockConfig } from '../src/config.js';
import { buildServer } from '../src/http/server.js';

const config: PaymentsMockConfig = {
  APP_ENV: 'local',
  PORT: 4000,
  PUBLIC_URL: 'http://localhost:4000',
  API_INTERNAL_URL: 'http://api.internal:3000',
  WEBHOOK_SECRET: 'webhook-secret-32-chars-minimum-123',
  PROVIDER_API_KEY: 'provider-key-32-chars-minimum-456',
  LOG_LEVEL: 'silent',
};

function makePayQuery(overrides: { returnUrl?: string; amountCents?: number } = {}) {
  const paymentId = randomUUID();
  const orderId = randomUUID();
  const amountCents = overrides.amountCents ?? 4999;
  const expiresAt = '2026-12-10T23:59:59.000Z';
  const returnUrl = overrides.returnUrl ?? `http://localhost:8080/orders/${orderId}`;
  const requestId = randomUUID();
  const sig = createHmac('sha256', config.WEBHOOK_SECRET)
    .update(
      buildCheckoutPayUrlCanonical({
        paymentId,
        orderId,
        amountCents,
        expiresAt,
        returnUrl,
      }),
      'utf8',
    )
    .digest('hex');

  return { paymentId, orderId, amountCents, expiresAt, returnUrl, requestId, sig };
}

function toQueryString(params: Record<string, string | number>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    sp.set(k, String(v));
  }
  return sp.toString();
}

function verifySig(header: string, rawBody: string): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header);
  if (!m) return false;
  const expected = createHmac('sha256', config.WEBHOOK_SECRET)
    .update(buildWebhookSignaturePayload(Number(m[1]), rawBody), 'utf8')
    .digest('hex');
  return expected === m[2];
}

describe('payments-mock /pay and /pay/action', () => {
  it('renders signed GET /pay with security headers, actions, return link, and delivery log', async () => {
    const app = buildServer(config);
    try {
      const q = makePayQuery({ returnUrl: 'http://localhost:8080/orders/123?tag="a"&x=<script>' });
      const res = await app.inject({
        method: 'GET',
        url: `/pay?${toQueryString(q)}`,
      });

      assert.equal(res.statusCode, 200);
      assert.match(String(res.headers['content-type']), /^text\/html/);
      assert.equal(res.headers['cache-control'], 'no-store');
      assert.equal(res.headers['referrer-policy'], 'no-referrer');

      const html = res.body;
      assert.ok(html.includes('$49.99'));
      assert.ok(html.includes(q.paymentId));
      assert.ok(html.includes('value="succeed"'));
      assert.ok(html.includes('value="fail"'));
      assert.ok(html.includes('value="slow"'));
      assert.ok(html.includes('value="chaos"'));
      assert.ok(html.includes('value="stay_succeed"'));
      assert.ok(html.includes('value="stay_fail"'));
      assert.ok(html.includes('value="stay_tampered"'));
      assert.ok(html.includes('Return to DropVault without paying'));
      assert.ok(
        html.includes(
          'href="http://localhost:8080/orders/123?tag=&quot;a&quot;&amp;x=&lt;script&gt;"',
        ),
      );
      assert.ok(html.includes('Webhook Delivery Log'));
      // Verify HTML escaping on returnUrl prevents unescaped <script> injection.
      assert.ok(!html.includes('<script>'));
      assert.ok(html.includes('&lt;script&gt;'));
    } finally {
      await app.close();
    }
  });

  it('HTML-escapes delivery log eventId and error strings on GET /pay', async () => {
    const fetchFn: typeof fetch = async () => {
      throw new Error('<img src=x onerror=alert(1)>');
    };

    const app = buildServer(config, { fetchFn });
    try {
      const q = makePayQuery();
      const simRes = await app.inject({
        method: 'POST',
        url: '/simulate',
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
        payload: {
          paymentId: q.paymentId,
          amountCents: q.amountCents,
          mode: 'sync',
          script: [{ type: 'payment.succeeded', eventId: '<svg onload=alert(2)>' }],
        },
      });
      assert.equal(simRes.statusCode, 200);

      const pageRes = await app.inject({
        method: 'GET',
        url: `/pay?${toQueryString(q)}`,
      });
      assert.equal(pageRes.statusCode, 200);
      assert.ok(!pageRes.body.includes('<svg'));
      assert.ok(!pageRes.body.includes('<img'));
      assert.ok(pageRes.body.includes('&lt;svg onload=alert(2)&gt;'));
      assert.ok(pageRes.body.includes('&lt;img src=x onerror=alert(1)&gt;'));
    } finally {
      await app.close();
    }
  });

  it('rejects tampered GET /pay and POST /pay/action with 400 and zero webhook calls', async () => {
    let fetchCalls = 0;
    const fetchFn: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    };

    const app = buildServer(config, { fetchFn });
    try {
      const q = makePayQuery();
      const badCases = [
        { ...q, sig: `${q.sig[0] === '0' ? '1' : '0'}${q.sig.slice(1)}` },
        { ...q, amountCents: q.amountCents + 1 },
        { ...q, returnUrl: 'https://evil.example/phish' },
        makePayQuery({ returnUrl: 'javascript:alert(1)' }),
      ];

      for (const bad of badCases) {
        const getRes = await app.inject({
          method: 'GET',
          url: `/pay?${toQueryString(bad)}`,
        });
        assert.equal(getRes.statusCode, 400);
        assert.ok(getRes.body.includes('Invalid or tampered payment link'));
        assert.ok(!getRes.body.includes('evil.example'));
        assert.ok(!getRes.body.includes('javascript:alert(1)'));

        const postRes = await app.inject({
          method: 'POST',
          url: '/pay/action',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          payload: toQueryString({ ...bad, action: 'succeed' }),
        });
        assert.equal(postRes.statusCode, 400);
      }

      // Unknown action or out-of-range slowDelayMs with valid signature must also return 400 with zero webhook calls.
      const unknownActionRes = await app.inject({
        method: 'POST',
        url: '/pay/action',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: toQueryString({ ...q, action: 'bogus' }),
      });
      assert.equal(unknownActionRes.statusCode, 400);

      const badDelayRes = await app.inject({
        method: 'POST',
        url: '/pay/action',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: toQueryString({ ...q, action: 'slow', slowDelayMs: 50 }),
      });
      assert.equal(badDelayRes.statusCode, 400);

      assert.equal(fetchCalls, 0);
    } finally {
      await app.close();
    }
  });

  it('propagates generated UUID x-request-id and keeps PRG self-redirect valid when pay link omits requestId', async () => {
    const sentRequestIds: string[] = [];
    const fetchFn: typeof fetch = async (_input, init) => {
      sentRequestIds.push(new Headers(init?.headers).get('x-request-id') ?? '');
      return new Response(JSON.stringify({ received: true, result: 'applied' }), { status: 200 });
    };

    const app = buildServer(config, { fetchFn });
    try {
      const { requestId: _omitted, ...withoutReqId } = makePayQuery();
      const pageRes = await app.inject({
        method: 'GET',
        url: `/pay?${toQueryString(withoutReqId)}`,
      });
      assert.equal(pageRes.statusCode, 200);
      assert.ok(!pageRes.body.includes('name="requestId"'));

      const stayRes = await app.inject({
        method: 'POST',
        url: '/pay/action',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: toQueryString({ ...withoutReqId, action: 'stay_succeed' }),
      });
      assert.equal(stayRes.statusCode, 303);
      const location = String(stayRes.headers.location);
      assert.ok(location.startsWith('/pay?'));
      assert.ok(!location.includes('requestId='));

      const followUp = await app.inject({ method: 'GET', url: location });
      assert.equal(followUp.statusCode, 200);
      assert.equal(sentRequestIds.length, 1);
      assert.match(
        sentRequestIds[0]!,
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      assert.ok(followUp.body.includes(sentRequestIds[0]!));
    } finally {
      await app.close();
    }
  });

  it('handles succeed and fail actions synchronously and redirects 303 to returnUrl', async () => {
    const sent: Array<{ sig: string; rawBody: string; requestId: string | null }> = [];
    const fetchFn: typeof fetch = async (_input, init) => {
      const headers = new Headers(init?.headers);
      sent.push({
        sig: headers.get('x-signature') ?? '',
        rawBody: String(init?.body ?? ''),
        requestId: headers.get('x-request-id'),
      });
      return new Response(JSON.stringify({ received: true, result: 'applied' }), { status: 200 });
    };

    const app = buildServer(config, { fetchFn });
    try {
      const q1 = makePayQuery();
      const okRes = await app.inject({
        method: 'POST',
        url: '/pay/action',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: toQueryString({ ...q1, action: 'succeed' }),
      });
      assert.equal(okRes.statusCode, 303);
      assert.equal(okRes.headers.location, q1.returnUrl);
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.requestId, q1.requestId);
      assert.ok(verifySig(sent[0]!.sig, sent[0]!.rawBody));
      assert.equal(
        PaymentWebhookPayload.parse(JSON.parse(sent[0]!.rawBody)).type,
        'payment.succeeded',
      );

      const q2 = makePayQuery();
      const failRes = await app.inject({
        method: 'POST',
        url: '/pay/action',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: toQueryString({ ...q2, action: 'fail' }),
      });
      assert.equal(failRes.statusCode, 303);
      assert.equal(failRes.headers.location, q2.returnUrl);
      assert.equal(sent.length, 2);
      assert.equal(
        PaymentWebhookPayload.parse(JSON.parse(sent[1]!.rawBody)).type,
        'payment.failed',
      );
    } finally {
      await app.close();
    }
  });

  it('handles slow action by redirecting immediately before firing delayed webhook', async () => {
    let resolveDelivered!: () => void;
    const delivered = new Promise<void>((resolve) => {
      resolveDelivered = resolve;
    });
    let calls = 0;

    const fetchFn: typeof fetch = async (_input, init) => {
      calls += 1;
      const body = PaymentWebhookPayload.parse(JSON.parse(String(init?.body ?? '')));
      assert.equal(body.type, 'payment.succeeded');
      resolveDelivered();
      return new Response(JSON.stringify({ received: true, result: 'applied' }), { status: 200 });
    };

    const app = buildServer(config, { fetchFn });
    try {
      const q = makePayQuery();
      const res = await app.inject({
        method: 'POST',
        url: '/pay/action',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: toQueryString({ ...q, action: 'slow', slowDelayMs: 100 }),
      });

      assert.equal(res.statusCode, 303);
      assert.equal(res.headers.location, q.returnUrl);
      assert.equal(calls, 0, 'slow action must redirect before firing webhook');

      await delivered;
      assert.equal(calls, 1);

      let deliveries: MockDeliveriesResponse['deliveries'] = [];
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const delivRes = await app.inject({
          method: 'GET',
          url: `/deliveries/${q.paymentId}`,
          headers: { 'x-api-key': config.PROVIDER_API_KEY },
        });
        const delivBody = MockDeliveriesResponse.parse(delivRes.json());
        if (delivBody.deliveries.length > 0) {
          deliveries = delivBody.deliveries;
          break;
        }
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.equal(deliveries.length, 1);
      assert.equal(deliveries[0]!.apiResult, 'applied');
    } finally {
      await app.close();
    }
  });

  it('cancels default 3000ms slow timer cleanly on app.close() without sending webhook', async () => {
    let calls = 0;
    const fetchFn: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ received: true, result: 'applied' }), { status: 200 });
    };

    const app = buildServer(config, { fetchFn });
    const q = makePayQuery();
    const res = await app.inject({
      method: 'POST',
      url: '/pay/action',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: toQueryString({ ...q, action: 'slow' }),
    });

    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, q.returnUrl);
    assert.equal(calls, 0);

    const start = performance.now();
    await app.close();
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 500, `expected immediate close, took ${elapsed}ms`);
    assert.equal(calls, 0);
  });

  it('runs chaos script (5 deliveries, first 2 concurrent) and renders them on PRG redirect back to /pay', async () => {
    const seen: Array<{ eventId: string; type: string; validSig: boolean }> = [];
    const trace: string[] = [];
    let inFlight = 0;
    let maxConcurrent = 0;
    let releaseFirstTwo!: () => void;
    const firstTwoArrived = new Promise<void>((resolve) => {
      releaseFirstTwo = resolve;
    });

    const fetchFn: typeof fetch = async (_input, init) => {
      const sig = new Headers(init?.headers).get('x-signature') ?? '';
      const rawBody = String(init?.body ?? '');
      const payload = PaymentWebhookPayload.parse(JSON.parse(rawBody));
      const validSig = verifySig(sig, rawBody);
      const stepIndex = seen.length;
      seen.push({ eventId: payload.eventId, type: payload.type, validSig });

      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      trace.push(`start:${stepIndex}`);
      if (stepIndex < 2) {
        if (inFlight === 2) {
          releaseFirstTwo();
        }
        await firstTwoArrived;
      }
      inFlight -= 1;
      trace.push(`end:${stepIndex}`);

      if (!validSig) {
        return new Response(
          JSON.stringify({ code: 'UNAUTHORIZED', message: 'bad sig', requestId: 'r' }),
          { status: 401 },
        );
      }
      const result = stepIndex === 0 ? 'applied' : stepIndex <= 2 ? 'duplicate' : 'ignored_stale';
      return new Response(JSON.stringify({ received: true, result }), { status: 200 });
    };

    const app = buildServer(config, { fetchFn });
    try {
      const q = makePayQuery();
      const chaosRes = await app.inject({
        method: 'POST',
        url: '/pay/action',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: toQueryString({ ...q, action: 'chaos' }),
      });

      assert.equal(chaosRes.statusCode, 303);
      const location = String(chaosRes.headers.location);
      assert.ok(location.startsWith('/pay?'));

      assert.equal(seen.length, 5);
      assert.equal(maxConcurrent, 2, 'first two chaos deliveries must overlap concurrently');
      const thirdStart = trace.indexOf('start:2');
      assert.ok(thirdStart > trace.indexOf('end:0'));
      assert.ok(thirdStart > trace.indexOf('end:1'));
      // First 3 share the same chaos dup eventId.
      assert.equal(seen[0]!.eventId, seen[1]!.eventId);
      assert.equal(seen[1]!.eventId, seen[2]!.eventId);
      assert.equal(seen[3]!.type, 'payment.failed');
      assert.equal(seen[4]!.type, 'payment.succeeded');
      assert.equal(seen[4]!.validSig, false);

      const followUp = await app.inject({ method: 'GET', url: location });
      assert.equal(followUp.statusCode, 200);
      for (const item of seen) {
        assert.ok(followUp.body.includes(item.eventId));
      }
      assert.ok(followUp.body.includes('applied'));
      assert.ok(followUp.body.includes('duplicate'));
      assert.ok(followUp.body.includes('ignored_stale'));
      assert.ok(followUp.body.includes('UNAUTHORIZED'));
    } finally {
      await app.close();
    }
  });

  it('supports manual stay_succeed, stay_fail, and stay_tampered triggers with PRG back to /pay', async () => {
    const fetchFn: typeof fetch = async (_input, init) => {
      const sig = new Headers(init?.headers).get('x-signature') ?? '';
      const rawBody = String(init?.body ?? '');
      if (!verifySig(sig, rawBody)) {
        return new Response(
          JSON.stringify({ code: 'UNAUTHORIZED', message: 'bad sig', requestId: 'r' }),
          { status: 401 },
        );
      }
      return new Response(JSON.stringify({ received: true, result: 'applied' }), { status: 200 });
    };

    const app = buildServer(config, { fetchFn });
    try {
      const q = makePayQuery();
      for (const action of ['stay_succeed', 'stay_fail', 'stay_tampered'] as const) {
        const res = await app.inject({
          method: 'POST',
          url: '/pay/action',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          payload: toQueryString({ ...q, action }),
        });
        assert.equal(res.statusCode, 303);
        assert.ok(String(res.headers.location).startsWith('/pay?'));
      }

      const delivRes = await app.inject({
        method: 'GET',
        url: `/deliveries/${q.paymentId}`,
        headers: { 'x-api-key': config.PROVIDER_API_KEY },
      });
      const delivBody = MockDeliveriesResponse.parse(delivRes.json());
      assert.equal(delivBody.deliveries.length, 3);
      assert.deepEqual(
        delivBody.deliveries.map((d) => [d.type, d.tampered, d.httpStatus]),
        [
          ['payment.succeeded', false, 200],
          ['payment.failed', false, 200],
          ['payment.succeeded', true, 401],
        ],
      );
    } finally {
      await app.close();
    }
  });
});
