import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../src/config.js';

const validEnv = {
  APP_ENV: 'local',
  PORT: '3000',
  DATABASE_URL: 'postgres://user:pass@localhost:5432/dropvault',
  PUBLIC_APP_URL: 'http://localhost:5173',
  WEBHOOK_SECRET: 'a'.repeat(32),
  PROVIDER_API_KEY: 'b'.repeat(32),
  TEST_CONTROLS: 'false',
};

describe('parseConfig', () => {
  it('accepts a valid local configuration', () => {
    const cfg = parseConfig(validEnv);
    expect(cfg.APP_ENV).toBe('local');
    expect(cfg.PORT).toBe(3000);
    expect(cfg.DB_POOL_MAX).toBe(20);
    expect(cfg.TEST_CONTROLS).toBe(false);
    expect(cfg.RESERVATION_TTL_SECONDS).toBe(420);
    expect(cfg.GIFT_CLAIM_TTL_HOURS).toBe(72);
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
});
