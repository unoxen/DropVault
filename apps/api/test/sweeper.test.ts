import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { ControllableClock } from '../src/clock.js';
import { ReservationSweeper } from '../src/jobs/sweeper.js';

function createDeferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('ReservationSweeper unit behavior', () => {
  it('enforces single-flight across overlapping tick() calls', async () => {
    const clock = new ControllableClock();
    const firstQueryDeferred = createDeferred<{ rows: Array<{ id: string }> }>();
    let poolQueryCalls = 0;

    const pool = {
      query: vi.fn(async () => {
        poolQueryCalls += 1;
        if (poolQueryCalls === 1) {
          return firstQueryDeferred.promise;
        }
        return { rows: [] };
      }),
      connect: vi.fn(),
    } as unknown as pg.Pool;

    const logger = { info: vi.fn(), error: vi.fn() };
    const sweeper = new ReservationSweeper({ pool, clock, logger });

    const tick1 = sweeper.tick();
    const tick2 = sweeper.tick();

    // Overlapping tick returns null immediately without querying pool
    expect(await tick2).toBeNull();
    expect(poolQueryCalls).toBe(1);

    firstQueryDeferred.resolve({ rows: [] });
    expect(await tick1).toEqual({ scannedCount: 0, expiredCount: 0 });
  });

  it('sweepNow waits for in-flight tick, advances to fresh clock.now(), uses FOR UPDATE (no SKIP LOCKED), and drains all batches', async () => {
    const clock = new ControllableClock();
    const scheduledGate = createDeferred<{ rows: Array<{ id: string }> }>();
    const observedPollNow: number[] = [];
    const observedLockSql: string[] = [];
    let pollCount = 0;

    // Simulate 3 due orders in forced mode across batchSize=2 (2 batches: [o1, o2], [o3])
    const pool = {
      query: vi.fn(async (_sql: string, params?: unknown[]) => {
        pollCount += 1;
        observedPollNow.push((params?.[0] as Date).getTime());
        if (pollCount === 1) {
          return scheduledGate.promise;
        }
        if (pollCount === 2) {
          return { rows: [{ id: 'ord-1' }, { id: 'ord-2' }] };
        }
        if (pollCount === 3) {
          return { rows: [{ id: 'ord-3' }] };
        }
        return { rows: [] };
      }),
      connect: vi.fn(async () => {
        return {
          query: vi.fn(async (sql: string, params?: unknown[]) => {
            if (sql.startsWith('BEGIN') || sql.startsWith('COMMIT') || sql.startsWith('ROLLBACK')) {
              return { rows: [], rowCount: 0 };
            }
            if (sql.includes('FROM orders WHERE id = $1')) {
              observedLockSql.push(sql);
              return { rows: [{ id: params?.[0] }], rowCount: 1 };
            }
            if (sql.startsWith('UPDATE orders')) {
              return {
                rows: [
                  {
                    id: params?.[0],
                    offer_id: 'offer-1',
                    recipient_id: 'player-1',
                    quantity: 1,
                    serials: null,
                  },
                ],
                rowCount: 1,
              };
            }
            if (sql.startsWith('UPDATE player_offer_usage') || sql.startsWith('UPDATE offers')) {
              return { rows: [], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
          }),
          release: vi.fn(),
        };
      }),
    } as unknown as pg.Pool;

    const logger = { info: vi.fn(), error: vi.fn() };
    const sweeper = new ReservationSweeper({ pool, clock, logger, batchSize: 2 });

    // Start scheduled tick at T0
    const t0Ms = clock.now().getTime();
    const tickPromise = sweeper.tick();
    expect(pollCount).toBe(1);

    // Advance clock +10 minutes while scheduled tick is still in-flight, then call sweepNow()
    clock.advance(600_000);
    const sweepNowPromise = sweeper.sweepNow();

    // sweepNow must NOT start its forced run until the in-flight tick completes
    await Promise.resolve();
    expect(pollCount).toBe(1);

    scheduledGate.resolve({ rows: [] });
    await tickPromise;
    const sweepRes = await sweepNowPromise;

    expect(sweepRes).toEqual({ scannedCount: 3, expiredCount: 3 });
    expect(pollCount).toBe(3);
    // Forced run read clock.now() AFTER the +600s advance
    expect(observedPollNow[0]).toBeLessThan(t0Ms + 600_000);
    expect(observedPollNow[1]).toBeGreaterThanOrEqual(t0Ms + 600_000);
    // Both forced batches read the exact same single clock snapshot
    expect(observedPollNow[1]).toBe(observedPollNow[2]);
    // Forced mode uses FOR UPDATE without SKIP LOCKED
    expect(observedLockSql).toHaveLength(3);
    for (const sql of observedLockSql) {
      expect(sql).toContain('FOR UPDATE');
      expect(sql).not.toContain('SKIP LOCKED');
    }
    expect(logger.info).toHaveBeenCalledTimes(3);
  });

  it('stop() awaits any in-flight sweep', async () => {
    const clock = new ControllableClock();
    const gate = createDeferred<{ rows: Array<{ id: string }> }>();
    let resolved = false;

    const pool = {
      query: vi.fn(async () => {
        const res = await gate.promise;
        resolved = true;
        return res;
      }),
    } as unknown as pg.Pool;

    const sweeper = new ReservationSweeper({
      pool,
      clock,
      logger: { info: vi.fn(), error: vi.fn() },
    });

    void sweeper.tick();
    const stopPromise = sweeper.stop();
    expect(resolved).toBe(false);

    gate.resolve({ rows: [] });
    await stopPromise;
    expect(resolved).toBe(true);
  });

  it('serializes two concurrent sweepNow() callers sequentially without overlapping runs', async () => {
    const clock = new ControllableClock();
    const firstGate = createDeferred<{ rows: Array<{ id: string }> }>();
    let activeRuns = 0;
    let maxConcurrentRuns = 0;
    let callIdx = 0;

    const pool = {
      query: vi.fn(async () => {
        callIdx += 1;
        activeRuns += 1;
        maxConcurrentRuns = Math.max(maxConcurrentRuns, activeRuns);
        try {
          if (callIdx === 1) {
            return await firstGate.promise;
          }
          return { rows: [] };
        } finally {
          activeRuns -= 1;
        }
      }),
    } as unknown as pg.Pool;

    const sweeper = new ReservationSweeper({
      pool,
      clock,
      logger: { info: vi.fn(), error: vi.fn() },
    });

    const p1 = sweeper.sweepNow();
    const p2 = sweeper.sweepNow();

    await Promise.resolve();
    expect(callIdx).toBe(1);
    expect(maxConcurrentRuns).toBe(1);

    firstGate.resolve({ rows: [] });
    await Promise.all([p1, p2]);
    expect(callIdx).toBe(2);
    expect(maxConcurrentRuns).toBe(1);
  });

  it('stop() breaks out of an in-flight candidate batch immediately without processing remaining orders', async () => {
    const clock = new ControllableClock();
    const firstOrderGate = createDeferred<{ rows: Array<{ id: string }>; rowCount: number }>();
    const processedOrderIds: string[] = [];

    const pool = {
      query: vi.fn(async () => ({
        rows: [{ id: 'ord-1' }, { id: 'ord-2' }, { id: 'ord-3' }],
      })),
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          if (sql.startsWith('BEGIN') || sql.startsWith('COMMIT') || sql.startsWith('ROLLBACK')) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes('FROM orders WHERE id = $1')) {
            const id = String(params?.[0]);
            processedOrderIds.push(id);
            if (id === 'ord-1') {
              return firstOrderGate.promise;
            }
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 0 };
        }),
        release: vi.fn(),
      })),
    } as unknown as pg.Pool;

    const sweeper = new ReservationSweeper({
      pool,
      clock,
      logger: { info: vi.fn(), error: vi.fn() },
    });

    const tickPromise = sweeper.tick();
    await vi.waitFor(() => {
      expect(processedOrderIds).toEqual(['ord-1']);
    });

    const stopPromise = sweeper.stop();
    firstOrderGate.resolve({ rows: [], rowCount: 0 });
    await stopPromise;
    await tickPromise;

    expect(processedOrderIds).toEqual(['ord-1']);
  });
});
