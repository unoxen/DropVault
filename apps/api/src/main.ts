import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ControllableClock, SystemClock } from './clock.js';
import { loadConfig } from './config.js';
import { runMigrations } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { seedDatabase } from './db/seed.js';
import { buildServer } from './http/server.js';

async function readVersion(): Promise<string> {
  const pkgPath = path.resolve(import.meta.dirname, '../package.json');
  const raw = await readFile(pkgPath, 'utf8');
  const parsed = JSON.parse(raw) as { version?: string };
  return parsed.version ?? '0.0.0';
}

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config);
  const clock = config.TEST_CONTROLS ? new ControllableClock() : new SystemClock();
  const version = await readVersion();
  const migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations');

  const app = buildServer({ config, pool, clock, version });

  await runMigrations(pool, migrationsDir, app.log);
  await seedDatabase(pool, clock, { logger: app.log });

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
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
