import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPool, withTransaction } from '../src/db/pool.js';

function makeMockPool(client: {
  query: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
}): pg.Pool {
  return {
    connect: vi.fn().mockResolvedValue(client),
  } as unknown as pg.Pool;
}

describe('createPool error listener and withTransaction unit behavior', () => {
  const poolsToClose: pg.Pool[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(poolsToClose.splice(0).map((p) => p.end().catch(() => {})));
  });

  it('attaches pool error listener that invokes onError without crashing', () => {
    const onError = vi.fn();
    const pool = createPool(
      {
        DATABASE_URL: 'postgres://dropvault:placeholder@127.0.0.1:5432/dropvault',
        DB_POOL_MAX: 2,
      },
      { onError },
    );
    poolsToClose.push(pool);

    const idleErr = new Error('idle client disconnected');
    expect(() => pool.emit('error', idleErr, {} as pg.PoolClient)).not.toThrow();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(idleErr, expect.anything());
  });

  it('uses safe fallback error listener when options are omitted', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pool = createPool({
      DATABASE_URL: 'postgres://dropvault:placeholder@127.0.0.1:5432/dropvault',
      DB_POOL_MAX: 2,
    });
    poolsToClose.push(pool);

    const idleErr = new Error('pg_terminate_backend');
    expect(() => pool.emit('error', idleErr, {} as pg.PoolClient)).not.toThrow();
    expect(consoleSpy).toHaveBeenCalledTimes(1);
  });

  it('withTransaction releases with destroy=false on normal commit', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const release = vi.fn();
    const pool = makeMockPool({ query, release });

    const out = await withTransaction(pool, async (client) => {
      await client.query('SELECT 1');
      return 'ok';
    });

    expect(out).toBe('ok');
    expect(query.mock.calls.map((c) => c[0])).toEqual([
      'BEGIN ISOLATION LEVEL READ COMMITTED',
      'SELECT 1',
      'COMMIT',
    ]);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(false);
  });

  it('withTransaction releases with destroy=false when fn throws and ROLLBACK succeeds', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const release = vi.fn();
    const pool = makeMockPool({ query, release });
    const fnErr = new Error('domain failure');

    await expect(
      withTransaction(pool, async () => {
        throw fnErr;
      }),
    ).rejects.toBe(fnErr);

    expect(query.mock.calls.map((c) => c[0])).toEqual([
      'BEGIN ISOLATION LEVEL READ COMMITTED',
      'ROLLBACK',
    ]);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(false);
  });

  it('withTransaction releases with destroy=true and rethrows original error when ROLLBACK rejects', async () => {
    const fnErr = new Error('original tx failure');
    const rollbackErr = new Error('connection dead during rollback');
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql === 'ROLLBACK') {
        throw rollbackErr;
      }
      return { rows: [] };
    });
    const release = vi.fn();
    const pool = makeMockPool({ query, release });

    await expect(
      withTransaction(pool, async () => {
        throw fnErr;
      }),
    ).rejects.toBe(fnErr);

    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
  });
});
