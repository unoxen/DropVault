import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

const MIGRATION_LOCK_KEY = '4815162342';

export interface MigrationLogger {
  info(obj: Record<string, unknown>, msg: string): void;
}

export async function runMigrations(
  pool: pg.Pool,
  migrationsDir: string,
  logger?: MigrationLogger,
): Promise<string[]> {
  let entries: string[];
  try {
    entries = await readdir(migrationsDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw err;
  }

  const files = entries.filter((f) => f.endsWith('.sql')).sort((a, b) => a.localeCompare(b, 'en'));
  if (files.length === 0) {
    return [];
  }

  const client = await pool.connect();
  const applied: string[] = [];
  let destroyClient = false;

  try {
    await client.query('SELECT pg_advisory_lock($1::bigint)', [MIGRATION_LOCK_KEY]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text primary key,
        checksum text not null,
        applied_at timestamptz not null default now()
      )
    `);

    const existingRows = await client.query<{ version: string; checksum: string }>(
      'SELECT version, checksum FROM schema_migrations',
    );
    const existingByVersion = new Map(existingRows.rows.map((r) => [r.version, r.checksum]));

    for (const file of files) {
      const fullPath = path.join(migrationsDir, file);
      const sql = await readFile(fullPath, 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');

      const recordedChecksum = existingByVersion.get(file);
      if (recordedChecksum !== undefined) {
        if (recordedChecksum !== checksum) {
          throw new Error(
            `Migration checksum mismatch for ${file}: expected ${recordedChecksum}, got ${checksum}`,
          );
        }
        continue;
      }

      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [
          file,
          checksum,
        ]);
        await client.query('COMMIT');
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          destroyClient = true;
        }
        throw err;
      }

      applied.push(file);
      logger?.info({ version: file }, 'Applied migration');
    }

    return applied;
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1::bigint)', [MIGRATION_LOCK_KEY]);
    } catch {
      destroyClient = true;
    }
    client.release(destroyClient);
  }
}

async function runCli(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('Invalid env DATABASE_URL: required');
    process.exit(1);
  }

  const migrationsDir =
    process.argv[2] ?? path.resolve(import.meta.dirname, '../../../../db/migrations');
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
  pool.on('error', (err) => {
    console.error('Idle PostgreSQL client error', err);
  });

  try {
    const applied = await runMigrations(pool, migrationsDir, {
      info: (obj, msg) => console.log(`${msg}: ${String(obj.version)}`),
    });
    if (applied.length === 0) {
      console.log('No pending migrations');
    }
  } finally {
    await pool.end();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
