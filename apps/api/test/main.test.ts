import { Writable } from 'node:stream';
import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ControllableClock, SystemClock } from '../src/clock.js';
import type { AppConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { buildServer } from '../src/http/server.js';
import { bootstrapApp } from '../src/main.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    APP_ENV: 'local',
    PORT: 3000,
    DATABASE_URL: 'postgres://dropvault:placeholder@127.0.0.1:5432/dropvault',
    DB_POOL_MAX: 2,
    LOG_LEVEL: 'error',
    PUBLIC_APP_URL: 'http://localhost:5173',
    WEBHOOK_SECRET: 'a'.repeat(32),
    PROVIDER_API_KEY: 'b'.repeat(32),
    TEST_CONTROLS: false,
    RESERVATION_TTL_SECONDS: 420,
    GIFT_CLAIM_TTL_HOURS: 72,
    SESSION_TTL_HOURS: 24,
    ...overrides,
  };
}

describe('bootstrapApp production seed guard and pool error logging', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((fn) => fn().catch(() => {})));
  });

  it('runs migrations and skips seedDatabase when APP_ENV=production', async () => {
    const runMigrationsFn = vi.fn().mockResolvedValue([]);
    const seedDatabaseFn = vi.fn();

    const { app, pool, clock } = await bootstrapApp({
      config: makeConfig({ APP_ENV: 'production', TEST_CONTROLS: false }),
      version: '0.1.0',
      migrationsDir: '/tmp/unused',
      runMigrationsFn,
      seedDatabaseFn,
    });
    cleanups.push(async () => {
      await app.close();
      await pool.end();
    });

    expect(clock).toBeInstanceOf(SystemClock);
    expect(runMigrationsFn).toHaveBeenCalledTimes(1);
    expect(seedDatabaseFn).not.toHaveBeenCalled();
  });

  it('runs migrations, seeds in local env, and forwards idle pool errors to app.log.error', async () => {
    const logChunks: string[] = [];
    const loggerStream = new Writable({
      write(chunk, _enc, cb) {
        logChunks.push(String(chunk));
        cb();
      },
    });
    const runMigrationsFn = vi.fn().mockResolvedValue([]);
    const seedDatabaseFn = vi.fn().mockResolvedValue({
      seeded: true,
      games: 3,
      offers: 150,
      units: 3000,
      users: 6,
      orders: 10,
    });

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { app, pool, clock } = await bootstrapApp({
        config: makeConfig({
          APP_ENV: 'local',
          TEST_CONTROLS: true,
          TEST_CONTROL_TOKEN: 'c'.repeat(32),
        }),
        version: '0.1.0',
        migrationsDir: '/tmp/unused',
        createPoolFn: (cfg, opts) => {
          const created = createPool(cfg, opts);
          // Emit before buildServerFn finishes to verify early-boot fallback logging does not crash.
          created.emit('error', new Error('early idle disconnect'), {} as pg.PoolClient);
          return created;
        },
        runMigrationsFn,
        seedDatabaseFn,
        buildServerFn: (deps) => buildServer({ ...deps, loggerStream }),
      });
      cleanups.push(async () => {
        await app.close();
        await pool.end();
      });

      expect(clock).toBeInstanceOf(ControllableClock);
      expect(consoleSpy).toHaveBeenCalledTimes(1);
      expect(runMigrationsFn).toHaveBeenCalledTimes(1);
      expect(seedDatabaseFn).toHaveBeenCalledTimes(1);

      expect(() =>
        pool.emit('error', new Error('idle disconnect test'), {} as pg.PoolClient),
      ).not.toThrow();
      const logs = logChunks.join('');
      expect(logs).toContain('Idle PostgreSQL client error');
      expect(logs).toContain('idle disconnect test');
    } finally {
      consoleSpy.mockRestore();
    }
  });
});
