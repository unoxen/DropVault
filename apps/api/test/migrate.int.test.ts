import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/db/migrate.js';

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.warn('Skipping migrate.int.test.ts: DATABASE_URL is unset');
}

describe.skipIf(!databaseUrl)('runMigrations integration', () => {
  const tempDbName = `dropvault_migrate_${randomUUID().replace(/-/g, '')}`;
  let adminPool: pg.Pool;
  let testPool: pg.Pool;
  let fixturesDir: string;

  beforeAll(async () => {
    adminPool = new pg.Pool({ connectionString: databaseUrl });
    await adminPool.query(`CREATE DATABASE "${tempDbName}"`);

    const targetUrl = new URL(databaseUrl!);
    targetUrl.pathname = `/${tempDbName}`;
    testPool = new pg.Pool({ connectionString: targetUrl.toString(), max: 5 });

    fixturesDir = await mkdtemp(path.join(os.tmpdir(), 'dropvault-migrations-'));
    await writeFile(
      path.join(fixturesDir, '001_create_items.sql'),
      'CREATE TABLE test_items (id int primary key);',
    );
    await writeFile(
      path.join(fixturesDir, '002_add_name.sql'),
      'ALTER TABLE test_items ADD COLUMN name text;',
    );
  });

  afterAll(async () => {
    await testPool?.end().catch(() => {});
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`).catch(() => {});
      await adminPool.end().catch(() => {});
    }
    if (fixturesDir) {
      await rm(fixturesDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('applies pending migrations, is idempotent, handles concurrent runs, and rejects checksum changes', async () => {
    const first = await runMigrations(testPool, fixturesDir);
    expect(first).toEqual(['001_create_items.sql', '002_add_name.sql']);

    const second = await runMigrations(testPool, fixturesDir);
    expect(second).toEqual([]);

    // Concurrent runs on a fresh migration file should both succeed with the file applied once
    await writeFile(
      path.join(fixturesDir, '003_concurrent.sql'),
      'CREATE TABLE test_concurrent (id int primary key);',
    );

    const [runA, runB] = await Promise.all([
      runMigrations(testPool, fixturesDir),
      runMigrations(testPool, fixturesDir),
    ]);
    const totalApplied = [...runA, ...runB];
    expect(totalApplied).toEqual(['003_concurrent.sql']);

    // Mutate an already-applied file and expect checksum failure
    await writeFile(
      path.join(fixturesDir, '001_create_items.sql'),
      'CREATE TABLE test_items (id int primary key, extra int);',
    );
    await expect(runMigrations(testPool, fixturesDir)).rejects.toThrow(/checksum mismatch/i);
  });
});
