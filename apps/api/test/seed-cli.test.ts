import { describe, expect, it } from 'vitest';
import { parseSeedCliOptions, SeedCliError } from '../src/seed.js';

const validEnv = {
  DATABASE_URL: 'postgres://dropvault:secret-pw@localhost:5432/dropvault',
};

describe('seed CLI option validation and production guard', () => {
  it('defaults APP_ENV to local and reset to false', () => {
    const opts = parseSeedCliOptions(validEnv, ['node', 'seed.js']);
    expect(opts).toEqual({
      databaseUrl: validEnv.DATABASE_URL,
      appEnv: 'local',
      reset: false,
    });
  });

  it('allows --reset when APP_ENV is local', () => {
    const opts = parseSeedCliOptions({ ...validEnv, APP_ENV: 'local' }, [
      'node',
      'seed.js',
      '--reset',
    ]);
    expect(opts.reset).toBe(true);
    expect(opts.appEnv).toBe('local');
  });

  it('allows non-reset run when APP_ENV is production', () => {
    const opts = parseSeedCliOptions({ ...validEnv, APP_ENV: 'production' }, ['node', 'seed.js']);
    expect(opts.reset).toBe(false);
    expect(opts.appEnv).toBe('production');
  });

  it('refuses --reset when APP_ENV is production', () => {
    expect(() =>
      parseSeedCliOptions({ ...validEnv, APP_ENV: 'production' }, ['node', 'seed.js', '--reset']),
    ).toThrow(SeedCliError);

    try {
      parseSeedCliOptions({ ...validEnv, APP_ENV: 'production' }, ['node', 'seed.js', '--reset']);
    } catch (err) {
      expect(err).toBeInstanceOf(SeedCliError);
      expect((err as SeedCliError).lines.join('\n')).toMatch(/APP_ENV=production/);
    }
  });

  it('rejects missing or malformed DATABASE_URL without leaking values', () => {
    expect(() => parseSeedCliOptions({}, ['node', 'seed.js'])).toThrow(SeedCliError);

    let caught: unknown;
    try {
      parseSeedCliOptions({ DATABASE_URL: 'not-a-valid-url-secret' }, ['node', 'seed.js']);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(SeedCliError);
    const cliErr = caught as SeedCliError;
    expect(cliErr.lines.some((l) => l.includes('DATABASE_URL'))).toBe(true);
    expect(cliErr.message).not.toContain('not-a-valid-url-secret');
  });

  it('rejects invalid APP_ENV values', () => {
    let caught: unknown;
    try {
      parseSeedCliOptions({ ...validEnv, APP_ENV: 'staging' }, ['node', 'seed.js']);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(SeedCliError);
    expect((caught as SeedCliError).lines.some((l) => l.includes('APP_ENV'))).toBe(true);
  });
});
