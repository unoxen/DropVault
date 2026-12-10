import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type pg from 'pg';
import { ControllableClock, SystemClock, type Clock } from './clock.js';
import { loadConfig, type AppConfig } from './config.js';
import { runMigrations, type MigrationLogger } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { seedDatabase, type SeedOptions, type SeedResult } from './db/seed.js';
import { buildServer, getServerWorkers } from './http/server.js';

async function readVersion(): Promise<string> {
  const pkgPath = path.resolve(import.meta.dirname, '../package.json');
  const raw = await readFile(pkgPath, 'utf8');
  const parsed = JSON.parse(raw) as { version?: string };
  return parsed.version ?? '0.0.0';
}

export interface BootDeps {
  config: AppConfig;
  version: string;
  migrationsDir: string;
  createPoolFn?: typeof createPool;
  runMigrationsFn?: (
    pool: pg.Pool,
    migrationsDir: string,
    logger?: MigrationLogger,
  ) => Promise<string[]>;
  seedDatabaseFn?: (pool: pg.Pool, clock: Clock, options?: SeedOptions) => Promise<SeedResult>;
  buildServerFn?: typeof buildServer;
}

export async function bootstrapApp(deps: BootDeps) {
  const {
    config,
    version,
    migrationsDir,
    createPoolFn = createPool,
    runMigrationsFn = runMigrations,
    seedDatabaseFn = seedDatabase,
    buildServerFn = buildServer,
  } = deps;

  let logPoolError: (err: Error) => void = (err) => {
    console.error('Idle PostgreSQL client error', err);
  };
  const pool = createPoolFn(config, {
    onError: (err) => logPoolError(err),
  });
  const clock = config.TEST_CONTROLS ? new ControllableClock() : new SystemClock();
  const app = buildServerFn({ config, pool, clock, version });
  logPoolError = (err) => {
    app.log.error({ err }, 'Idle PostgreSQL client error');
  };

  try {
    await runMigrationsFn(pool, migrationsDir, app.log);
    if (config.APP_ENV !== 'production') {
      await seedDatabaseFn(pool, clock, { logger: app.log });
    }
  } catch (err) {
    await app.close().catch(() => {});
    await pool.end().catch(() => {});
    throw err;
  }

  return { app, pool, clock };
}

async function main(): Promise<void> {
  const config = loadConfig();
  const version = await readVersion();
  const migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations');
  const { app, pool } = await bootstrapApp({ config, version, migrationsDir });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'Shutting down');
    try {
      await app.close();
      await pool.end();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });

  await app.listen({ host: '0.0.0.0', port: config.PORT });

  const workers = getServerWorkers(app);
  workers?.sweeper.start();
  workers?.refundWorker.start();
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
