import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../src/config.js';

const validEnv = {
  APP_ENV: 'local',
  PORT: '3000',
  DATABASE_URL: 'postgres://user:pass@localhost:5432/dropvault',
  PUBLIC_APP_URL: 'http://localhost:5173',
  PAYMENTS_PUBLIC_URL: 'http://localhost:4000',
  PAYMENTS_INTERNAL_URL: 'http://localhost:4000',
  WEBHOOK_SECRET: 'a'.repeat(32),
  PROVIDER_API_KEY: 'b'.repeat(32),
  TEST_CONTROLS: 'false',
};

describe('parseConfig', () => {
  it('accepts a valid local configuration and applies defaults', () => {
    const cfg = parseConfig(validEnv);
    expect(cfg.APP_ENV).toBe('local');
    expect(cfg.PORT).toBe(3000);
    expect(cfg.DB_POOL_MAX).toBe(20);
    expect(cfg.TEST_CONTROLS).toBe(false);
    expect(cfg.RESERVATION_TTL_SECONDS).toBe(420);
    expect(cfg.GIFT_CLAIM_TTL_HOURS).toBe(72);
    expect(cfg.SESSION_TTL_HOURS).toBe(24);
  });

  it('fails when WEBHOOK_SECRET is missing', () => {
    const { WEBHOOK_SECRET: _, ...missing } = validEnv;
    expect(() => parseConfig(missing)).toThrow(ConfigError);
    try {
      parseConfig(missing);
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const issues = (err as ConfigError).issues;
      expect(issues.some((i) => i.key === 'WEBHOOK_SECRET')).toBe(true);
    }
  });

  it('rejects short secrets (31 chars) without leaking secret values in error messages', () => {
    const leakedSecret = 'super-secret-value-31-chars-len';
    expect(leakedSecret).toHaveLength(31);

    let caught: unknown;
    try {
      parseConfig({
        ...validEnv,
        WEBHOOK_SECRET: leakedSecret,
        PROVIDER_API_KEY: 'another-short-key',
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    const cfgErr = caught as ConfigError;
    expect(cfgErr.issues.some((i) => i.key === 'WEBHOOK_SECRET')).toBe(true);
    expect(cfgErr.issues.some((i) => i.key === 'PROVIDER_API_KEY')).toBe(true);
    expect(cfgErr.message).not.toContain(leakedSecret);
    expect(cfgErr.message).not.toContain('another-short-key');
  });

  it('refuses TEST_CONTROLS=true when APP_ENV=production', () => {
    expect(() =>
      parseConfig({
        ...validEnv,
        APP_ENV: 'production',
        TEST_CONTROLS: 'true',
        TEST_CONTROL_TOKEN: 'c'.repeat(32),
      }),
    ).toThrow(ConfigError);
  });

  it('requires TEST_CONTROL_TOKEN when TEST_CONTROLS=true', () => {
    expect(() =>
      parseConfig({
        ...validEnv,
        TEST_CONTROLS: 'true',
      }),
    ).toThrow(ConfigError);
  });

  it('handles booleanString edge cases and numeric range boundaries', () => {
    // Empty string defaults TEST_CONTROLS to false
    expect(parseConfig({ ...validEnv, TEST_CONTROLS: '' }).TEST_CONTROLS).toBe(false);

    // Invalid boolean string rejected
    expect(() => parseConfig({ ...validEnv, TEST_CONTROLS: 'yes' })).toThrow(ConfigError);

    // PORT boundaries
    expect(parseConfig({ ...validEnv, PORT: '1' }).PORT).toBe(1);
    expect(parseConfig({ ...validEnv, PORT: '65535' }).PORT).toBe(65535);
    expect(() => parseConfig({ ...validEnv, PORT: '0' })).toThrow(ConfigError);
    expect(() => parseConfig({ ...validEnv, PORT: '65536' })).toThrow(ConfigError);

    // DB_POOL_MAX boundaries
    expect(parseConfig({ ...validEnv, DB_POOL_MAX: '1' }).DB_POOL_MAX).toBe(1);
    expect(parseConfig({ ...validEnv, DB_POOL_MAX: '200' }).DB_POOL_MAX).toBe(200);
    expect(() => parseConfig({ ...validEnv, DB_POOL_MAX: '0' })).toThrow(ConfigError);
    expect(() => parseConfig({ ...validEnv, DB_POOL_MAX: '201' })).toThrow(ConfigError);

    // SESSION_TTL_HOURS boundaries
    expect(parseConfig({ ...validEnv, SESSION_TTL_HOURS: '1' }).SESSION_TTL_HOURS).toBe(1);
    for (const invalid of ['0', '-1', '1.5', 'abc']) {
      let caught: unknown;
      try {
        parseConfig({ ...validEnv, SESSION_TTL_HOURS: invalid });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ConfigError);
      expect((caught as ConfigError).issues.some((i) => i.key === 'SESSION_TTL_HOURS')).toBe(true);
    }
  });

  it('requires valid URLs for PAYMENTS_PUBLIC_URL and PAYMENTS_INTERNAL_URL', () => {
    const { PAYMENTS_PUBLIC_URL: _pub, ...noPub } = validEnv;
    expect(() => parseConfig(noPub)).toThrow(ConfigError);

    const { PAYMENTS_INTERNAL_URL: _int, ...noInt } = validEnv;
    expect(() => parseConfig(noInt)).toThrow(ConfigError);

    expect(() => parseConfig({ ...validEnv, PAYMENTS_PUBLIC_URL: 'not-a-url' })).toThrow(
      ConfigError,
    );
    expect(() => parseConfig({ ...validEnv, PAYMENTS_INTERNAL_URL: 'not-a-url' })).toThrow(
      ConfigError,
    );
  });
});
