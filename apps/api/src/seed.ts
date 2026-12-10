import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { z } from 'zod';
import { SystemClock } from './clock.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';

const SeedEnvSchema = z.object({
  DATABASE_URL: z.string().min(1).url(),
  APP_ENV: z.enum(['local', 'production']).default('local'),
});

export interface SeedCliOptions {
  databaseUrl: string;
  appEnv: 'local' | 'production';
  reset: boolean;
}

export class SeedCliError extends Error {
  readonly lines: string[];

  constructor(lines: string[]) {
    super(lines.join('; '));
    this.name = 'SeedCliError';
    this.lines = lines;
  }
}

export function parseSeedCliOptions(
  env: Record<string, string | undefined>,
  argv: readonly string[],
): SeedCliOptions {
  const parsed = SeedEnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => {
      const key = issue.path.length > 0 ? issue.path.join('.') : 'ENV';
      return `Invalid env ${key}: ${issue.message}`;
    });
    throw new SeedCliError(lines);
  }

  const reset = argv.includes('--reset');
  if (reset && parsed.data.APP_ENV === 'production') {
    throw new SeedCliError(['Refusing to run seed --reset when APP_ENV=production']);
  }

  return {
    databaseUrl: parsed.data.DATABASE_URL,
    appEnv: parsed.data.APP_ENV,
    reset,
  };
}

async function main(): Promise<void> {
  let options: SeedCliOptions;
  try {
    options = parseSeedCliOptions(process.env, process.argv);
  } catch (err) {
    if (err instanceof SeedCliError) {
      for (const line of err.lines) {
        console.error(line);
      }
      process.exit(1);
    }
    throw err;
  }

  const pool = new pg.Pool({
    connectionString: options.databaseUrl,
    max: 2,
    connectionTimeoutMillis: 10_000,
    application_name: 'dropvault-seed',
    options:
      '-c lock_timeout=3000 -c statement_timeout=5000 -c idle_in_transaction_session_timeout=10000',
  });
  pool.on('error', (err) => {
    console.error('Idle PostgreSQL client error', err);
  });

  const logger = {
    info: (obj: Record<string, unknown>, msg: string) => {
      console.log(JSON.stringify({ msg, ...obj }));
    },
  };

  const migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations');

  try {
    await runMigrations(pool, migrationsDir, logger);
    const summary = await seedDatabase(pool, new SystemClock(), { reset: options.reset, logger });
    console.log(
      `Seed complete: seeded=${summary.seeded} games=${summary.games} offers=${summary.offers} units=${summary.units} users=${summary.users} orders=${summary.orders}`,
    );
  } finally {
    await pool.end();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
