import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { ControllableClock } from '../src/clock.js';
import {
  HttpRefundProviderClient,
  RefundWorker,
  type RefundProviderClient,
} from '../src/jobs/refunds.js';

describe('RefundWorker unit behavior', () => {
  it('never holds a pool client during provider HTTP call, marks refunded on success, and retries after provider failure', async () => {
    const clock = new ControllableClock();
    const events: string[] = [];

    const dbState = new Map<
      string,
      { orderId: string; amountCents: number; status: string; refundRef: string | null }
    >([
      ['pay-1', { orderId: 'ord-1', amountCents: 1500, status: 'refund_pending', refundRef: null }],
    ]);

    const pool = {
      connect: vi.fn(() => {
        throw new Error('RefundWorker must not hold a checked-out pool client across HTTP');
      }),
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes("WHERE status = 'refund_pending'")) {
          events.push('db:select_pending');
          const rows = [...dbState.entries()]
            .filter(([, v]) => v.status === 'refund_pending')
            .map(([id, v]) => ({ id, order_id: v.orderId, amount_cents: v.amountCents }));
          return { rows, rowCount: rows.length };
        }
        if (sql.startsWith('UPDATE payments')) {
          events.push('db:update_refunded');
          const [id, refundRef] = params as [string, string, Date];
          const row = dbState.get(id);
          if (row && row.status === 'refund_pending') {
            row.status = 'refunded';
            row.refundRef = refundRef;
            return { rows: [{ id, order_id: row.orderId }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      }),
    } as unknown as pg.Pool;

    let attempt = 0;
    const provider: RefundProviderClient = {
      refundPayment: vi.fn(async ({ paymentId }) => {
        attempt += 1;
        events.push(`http:refund:${paymentId}:attempt${attempt}`);
        if (attempt === 1) {
          throw new Error('transient network error');
        }
        return { refundRef: 'ref_abc123' };
      }),
    };

    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const worker = new RefundWorker({ pool, clock, provider, logger });

    // First run: provider fails -> remains refund_pending
    const res1 = await worker.processPendingOnce();
    expect(res1).toEqual({ processed: 1, refunded: 0, failed: 1 });
    expect(dbState.get('pay-1')?.status).toBe('refund_pending');
    expect(logger.warn).toHaveBeenCalledTimes(1);

    // Second run: provider succeeds -> transitions to refunded
    const res2 = await worker.processPendingOnce();
    expect(res2).toEqual({ processed: 1, refunded: 1, failed: 0 });
    expect(dbState.get('pay-1')?.status).toBe('refunded');
    expect(dbState.get('pay-1')?.refundRef).toBe('ref_abc123');
    expect(pool.connect).not.toHaveBeenCalled();

    // Order of operations proves DB select completed before HTTP, and DB update ran only after HTTP succeeded
    expect(events).toEqual([
      'db:select_pending',
      'http:refund:pay-1:attempt1',
      'db:select_pending',
      'http:refund:pay-1:attempt2',
      'db:update_refunded',
    ]);
  });

  it('HttpRefundProviderClient sends required headers/body and validates ProviderRefundResponse', async () => {
    const fetchCalls: Array<{ url: string; init: RequestInit }> = [];
    const fetchStub = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      fetchCalls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ refundRef: 'ref_http_1', status: 'refunded' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchStub as typeof fetch;
    try {
      const client = new HttpRefundProviderClient({
        baseUrl: 'http://payments-mock:4000/',
        apiKey: 'secret-provider-key-32-characters!!',
      });
      const res = await client.refundPayment({
        paymentId: '11111111-1111-4111-8111-111111111111',
        amountCents: 2500,
        requestId: 'req-123',
      });
      expect(res).toEqual({ refundRef: 'ref_http_1' });
      expect(fetchCalls).toHaveLength(1);
      expect(fetchCalls[0]!.url).toBe('http://payments-mock:4000/refunds');
      expect(fetchCalls[0]!.init.headers).toEqual({
        'content-type': 'application/json',
        'x-api-key': 'secret-provider-key-32-characters!!',
        'idempotency-key': '11111111-1111-4111-8111-111111111111',
        'x-request-id': 'req-123',
      });
      expect(fetchCalls[0]!.init.body).toBe(
        JSON.stringify({ paymentId: '11111111-1111-4111-8111-111111111111', amountCents: 2500 }),
      );

      fetchStub.mockResolvedValueOnce(new Response('bad gateway', { status: 502 }));
      await expect(
        client.refundPayment({
          paymentId: '11111111-1111-4111-8111-111111111111',
          amountCents: 2500,
          requestId: 'req-124',
        }),
      ).rejects.toThrow('HTTP 502');

      // Malformed provider response fails schema validation
      fetchStub.mockResolvedValueOnce(
        new Response(JSON.stringify({ refundRef: '', status: 'pending' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      await expect(
        client.refundPayment({
          paymentId: '11111111-1111-4111-8111-111111111111',
          amountCents: 2500,
          requestId: 'req-125',
        }),
      ).rejects.toThrow();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('triggerSoon() runs tick only when started and stop() awaits in-flight work', async () => {
    const clock = new ControllableClock();
    let resolveQuery!: (v: { rows: unknown[] }) => void;
    let queryCount = 0;

    const pool = {
      query: vi.fn(async () => {
        queryCount += 1;
        return new Promise<{ rows: unknown[] }>((res) => {
          resolveQuery = res;
        });
      }),
    } as unknown as pg.Pool;

    const worker = new RefundWorker({
      pool,
      clock,
      provider: { refundPayment: vi.fn() },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      intervalMs: 60_000,
    });

    // Not started -> triggerSoon is a no-op
    worker.triggerSoon();
    await new Promise((r) => setImmediate(r));
    expect(queryCount).toBe(0);

    // Started -> triggerSoon schedules tick, and stop() waits for in-flight query
    worker.start();
    worker.triggerSoon();
    await new Promise((r) => setImmediate(r));
    expect(queryCount).toBe(1);

    let stopped = false;
    const stopPromise = worker.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);

    resolveQuery({ rows: [] });
    await stopPromise;
    expect(stopped).toBe(true);
  });

  it('aborts in-flight provider call on stop(), skips remaining rows without warning, and resets cleanly on restart', async () => {
    const clock = new ControllableClock();
    const pendingRows = [
      { id: 'pay-1', order_id: 'ord-1', amount_cents: 1000 },
      { id: 'pay-2', order_id: 'ord-2', amount_cents: 2000 },
      { id: 'pay-3', order_id: 'ord-3', amount_cents: 3000 },
    ];
    let updatedIds: string[] = [];

    const pool = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes("WHERE status = 'refund_pending'")) {
          return { rows: pendingRows, rowCount: pendingRows.length };
        }
        if (sql.startsWith('UPDATE payments')) {
          const [id] = params as [string];
          updatedIds.push(id);
          return { rows: [{ id, order_id: `ord-${id}` }], rowCount: 1 };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      }),
    } as unknown as pg.Pool;

    let row1EnteredResolve!: () => void;
    const row1Entered = new Promise<void>((r) => {
      row1EnteredResolve = r;
    });
    const observedSignals: AbortSignal[] = [];

    const provider: RefundProviderClient = {
      refundPayment: vi.fn(({ paymentId, signal }) => {
        if (signal) {
          observedSignals.push(signal);
        }
        if (paymentId === 'pay-1' && observedSignals.length === 1) {
          row1EnteredResolve();
          return new Promise<{ refundRef: string }>((_resolve, reject) => {
            signal?.addEventListener(
              'abort',
              () => {
                reject(signal.reason ?? new Error('aborted'));
              },
              { once: true },
            );
          });
        }
        return Promise.resolve({ refundRef: `ref_${paymentId}` });
      }),
    };

    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const worker = new RefundWorker({
      pool,
      clock,
      provider,
      logger,
      intervalMs: 60_000,
    });

    worker.start();
    const tickPromise = worker.tick();
    await row1Entered;

    expect(observedSignals).toHaveLength(1);
    expect(observedSignals[0]!.aborted).toBe(false);

    const startMs = performance.now();
    await worker.stop();
    const stopElapsedMs = performance.now() - startMs;
    const tickResult = await tickPromise;

    expect(stopElapsedMs).toBeLessThan(500);
    expect(observedSignals[0]!.aborted).toBe(true);
    expect(provider.refundPayment).toHaveBeenCalledTimes(1);
    expect(updatedIds).toEqual([]);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    expect(tickResult).toEqual({ processed: 0, refunded: 0, failed: 0 });

    // Restarting resets stopping/AbortController so subsequent batches proceed normally.
    worker.start();
    const nextResult = await worker.tick();
    expect(nextResult).toEqual({ processed: 3, refunded: 3, failed: 0 });
    expect(observedSignals[1]!.aborted).toBe(false);
    expect(updatedIds).toEqual(['pay-1', 'pay-2', 'pay-3']);
    await worker.stop();
  });

  it('HttpRefundProviderClient.refundPayment aborts promptly when caller signal aborts', async () => {
    let fetchSignal: AbortSignal | undefined;
    let fetchEnteredResolve!: () => void;
    const fetchEntered = new Promise<void>((r) => {
      fetchEnteredResolve = r;
    });

    const fetchStub = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      fetchSignal = init?.signal ?? undefined;
      fetchEnteredResolve();
      return new Promise<Response>((_resolve, reject) => {
        if (fetchSignal?.aborted) {
          reject(fetchSignal.reason ?? new Error('aborted'));
          return;
        }
        fetchSignal?.addEventListener(
          'abort',
          () => {
            reject(fetchSignal?.reason ?? new Error('aborted'));
          },
          { once: true },
        );
      });
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchStub as typeof fetch;
    try {
      const client = new HttpRefundProviderClient({
        baseUrl: 'http://payments-mock:4000',
        apiKey: 'secret-provider-key-32-characters!!',
        timeoutMs: 30_000,
      });

      const callerController = new AbortController();
      const pending = client.refundPayment({
        paymentId: '11111111-1111-4111-8111-111111111111',
        amountCents: 2500,
        requestId: 'req-abort',
        signal: callerController.signal,
      });

      await fetchEntered;
      expect(fetchSignal).toBeDefined();
      expect(fetchSignal?.aborted).toBe(false);

      const abortReason = new Error('shutdown abort');
      const startMs = performance.now();
      callerController.abort(abortReason);

      await expect(pending).rejects.toThrow('shutdown abort');
      expect(performance.now() - startMs).toBeLessThan(500);
      expect(fetchSignal?.aborted).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
