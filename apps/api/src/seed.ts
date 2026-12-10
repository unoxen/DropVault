import path from 'node:path';
import pg from 'pg';
import { z } from 'zod';
import { SystemClock } from './clock.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';

const SeedEnvSchema = z.object({
  DATABASE_URL: z.string().min(1).url(),
  APP_ENV: z.enum(['local', 'production']).default('local'),
});

async function main(): Promise<void> {
  const parsed = SeedEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path.length > 0 ? issue.path.join('.') : 'ENV';
      console.error(`Invalid env ${key}: ${issue.message}`);
    }
    process.exit(1);
  }

  const reset = process.argv.includes('--reset');
  if (reset && parsed.data.APP_ENV === 'production') {
    console.error('Refusing to run seed --reset when APP_ENV=production');
    process.exit(1);
  }

  const pool = new pg.Pool({
    connectionString: parsed.data.DATABASE_URL,
    max: 2,
    connectionTimeoutMillis: 10_000,
    application_name: 'dropvault-seed',
    options:
      '-c lock_timeout=3000 -c statement_timeout=5000 -c idle_in_transaction_session_timeout=10000',
  });

  const logger = {
    info: (obj: Record<string, unknown>, msg: string) => {
      console.log(JSON.stringify({ msg, ...obj }));
    },
  };

  const migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations');

  try {
    await runMigrations(pool, migrationsDir, logger);
    const summary = await seedDatabase(pool, new SystemClock(), { reset, logger });
    console.log(
      `Seed complete: seeded=${summary.seeded} games=${summary.games} offers=${summary.offers} units=${summary.units} users=${summary.users} orders=${summary.orders}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
