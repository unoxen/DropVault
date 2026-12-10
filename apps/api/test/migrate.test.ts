import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '../src/db/migrate.js';

describe('runMigrations poisoned client handling', () => {
  const dirsToClean: string[] = [];

  afterEach(async () => {
    await Promise.all(
      dirsToClean.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => {})),
    );
  });

  it('destroys client (release(true)) when pg_advisory_unlock fails in finally', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'dropvault-mig-unit-'));
    dirsToClean.push(dir);
    await writeFile(path.join(dir, '001_noop.sql'), 'SELECT 1;');

    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT version, checksum FROM schema_migrations')) {
        return { rows: [] };
      }
      if (sql.includes('pg_advisory_unlock')) {
        throw new Error('connection lost before unlock');
      }
      return { rows: [] };
    });
    const release = vi.fn();
    const mockPool = {
      connect: vi.fn().mockResolvedValue({ query, release }),
    } as unknown as pg.Pool;

    const applied = await runMigrations(mockPool, dir);
    expect(applied).toEqual(['001_noop.sql']);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
  });

  it('destroys client (release(true)) and rethrows original error when migration ROLLBACK fails', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'dropvault-mig-unit-'));
    dirsToClean.push(dir);
    await writeFile(path.join(dir, '001_bad.sql'), 'BAD SQL;');

    const sqlErr = new Error('syntax error in migration');
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT version, checksum FROM schema_migrations')) {
        return { rows: [] };
      }
      if (sql === 'BAD SQL;') {
        throw sqlErr;
      }
      if (sql === 'ROLLBACK') {
        throw new Error('rollback failed');
      }
      return { rows: [] };
    });
    const release = vi.fn();
    const mockPool = {
      connect: vi.fn().mockResolvedValue({ query, release }),
    } as unknown as pg.Pool;

    await expect(runMigrations(mockPool, dir)).rejects.toBe(sqlErr);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(true);
  });
});
