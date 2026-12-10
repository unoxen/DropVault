import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/db/migrate.js';

const databaseUrl = process.env.DATABASE_URL;
const requireDb = process.env.CI === 'true' || process.env.REQUIRE_DB === 'true';

if (!databaseUrl) {
  if (requireDb) {
    throw new Error('migrate.int.test.ts requires DATABASE_URL when CI=true or REQUIRE_DB=true');
  }
  console.warn('Skipping migrate.int.test.ts: DATABASE_URL is unset');
}

describe.skipIf(!databaseUrl)('runMigrations integration', () => {
  const suffix = randomUUID().replace(/-/g, '');
  const tempDbName = `dropvault_migrate_${suffix}`;
  const concurrentDbName = `dropvault_migrate_conc_${suffix}`;
  let adminPool: pg.Pool;
  let testPool: pg.Pool;
  let concurrentPool: pg.Pool;
  const dirsToClean: string[] = [];

  async function createFixturesDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'dropvault-migrations-'));
    dirsToClean.push(dir);
    return dir;
  }

  beforeAll(async () => {
    adminPool = new pg.Pool({ connectionString: databaseUrl });
    adminPool.on('error', () => {});
    await adminPool.query(`CREATE DATABASE "${tempDbName}"`);
    await adminPool.query(`CREATE DATABASE "${concurrentDbName}"`);

    const targetUrl = new URL(databaseUrl!);
    targetUrl.pathname = `/${tempDbName}`;
    testPool = new pg.Pool({ connectionString: targetUrl.toString(), max: 5 });
    testPool.on('error', () => {});

    const concUrl = new URL(databaseUrl!);
    concUrl.pathname = `/${concurrentDbName}`;
    concurrentPool = new pg.Pool({ connectionString: concUrl.toString(), max: 10 });
    concurrentPool.on('error', () => {});
  });

  afterAll(async () => {
    await testPool?.end().catch(() => {});
    await concurrentPool?.end().catch(() => {});
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`).catch(() => {});
      await adminPool
        .query(`DROP DATABASE IF EXISTS "${concurrentDbName}" WITH (FORCE)`)
        .catch(() => {});
      await adminPool.end().catch(() => {});
    }
    await Promise.all(
      dirsToClean.map((d) => rm(d, { recursive: true, force: true }).catch(() => {})),
    );
  });

  it('returns empty array for missing or empty migrations directory', async () => {
    const emptyDir = await createFixturesDir();
    await expect(runMigrations(testPool, emptyDir)).resolves.toEqual([]);
    await expect(runMigrations(testPool, path.join(emptyDir, 'nonexistent'))).resolves.toEqual([]);
  });

  it('applies pending migrations in lexicographic order and is idempotent', async () => {
    const dir = await createFixturesDir();
    // Write 002 before 001 to verify lexicographic ordering regardless of creation time
    await writeFile(
      path.join(dir, '002_add_name.sql'),
      'ALTER TABLE test_items ADD COLUMN name text;',
    );
    await writeFile(
      path.join(dir, '001_create_items.sql'),
      'CREATE TABLE test_items (id int primary key);',
    );

    const first = await runMigrations(testPool, dir);
    expect(first).toEqual(['001_create_items.sql', '002_add_name.sql']);

    const second = await runMigrations(testPool, dir);
    expect(second).toEqual([]);
  });

  it('handles 5 concurrent first-boot runs on a fresh database safely', async () => {
    const dir = await createFixturesDir();
    await writeFile(
      path.join(dir, '001_first_boot_concurrent.sql'),
      'CREATE TABLE test_concurrent (id int primary key);',
    );

    const runs = await Promise.all(
      Array.from({ length: 5 }, () => runMigrations(concurrentPool, dir)),
    );
    const totalApplied = runs.flat();
    expect(totalApplied).toEqual(['001_first_boot_concurrent.sql']);
  });

  it('rejects checksum changes on an already-applied migration', async () => {
    const dir = await createFixturesDir();
    await writeFile(
      path.join(dir, '004_checksum.sql'),
      'CREATE TABLE test_checksum (id int primary key);',
    );
    await expect(runMigrations(testPool, dir)).resolves.toEqual(['004_checksum.sql']);

    await writeFile(
      path.join(dir, '004_checksum.sql'),
      'CREATE TABLE test_checksum (id int primary key, extra int);',
    );
    await expect(runMigrations(testPool, dir)).rejects.toThrow(/checksum mismatch/i);
  });

  it('rolls back partial DDL atomically when a migration fails midway', async () => {
    const dir = await createFixturesDir();
    await writeFile(
      path.join(dir, '005_failing.sql'),
      'CREATE TABLE should_not_exist (id int primary key); SELECT * FROM definitely_missing_table;',
    );

    await expect(runMigrations(testPool, dir)).rejects.toThrow();

    const tableCheck = await testPool.query<{ exists: boolean }>(
      `SELECT to_regclass('public.should_not_exist') IS NOT NULL AS exists`,
    );
    expect(tableCheck.rows[0]!.exists).toBe(false);

    const migCheck = await testPool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM schema_migrations WHERE version = '005_failing.sql'`,
    );
    expect(Number(migCheck.rows[0]!.c)).toBe(0);
  });
});
