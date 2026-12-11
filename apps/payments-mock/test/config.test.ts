import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ConfigError, parseConfig } from '../src/config.js';

const validEnv = {
  APP_ENV: 'local',
  PORT: '4000',
  PUBLIC_URL: 'http://localhost:4000',
  API_INTERNAL_URL: 'http://localhost:3000',
  WEBHOOK_SECRET: 'a'.repeat(32),
  PROVIDER_API_KEY: 'b'.repeat(32),
};

describe('payments-mock parseConfig', () => {
  it('accepts valid configuration and applies defaults', () => {
    const cfg = parseConfig(validEnv);
    assert.equal(cfg.APP_ENV, 'local');
    assert.equal(cfg.PORT, 4000);
    assert.equal(cfg.LOG_LEVEL, 'info');
  });

  it('rejects short secrets without leaking their values', () => {
    const shortSecret = 'mock-short-secret-value-12345';
    assert.throws(
      () =>
        parseConfig({
          ...validEnv,
          WEBHOOK_SECRET: shortSecret,
          PROVIDER_API_KEY: 'short-api-key',
        }),
      (err: unknown) => {
        assert.ok(err instanceof ConfigError);
        assert.ok(err.issues.some((i) => i.key === 'WEBHOOK_SECRET'));
        assert.ok(err.issues.some((i) => i.key === 'PROVIDER_API_KEY'));
        assert.ok(!err.message.includes(shortSecret));
        assert.ok(!err.message.includes('short-api-key'));
        return true;
      },
    );
  });

  it('rejects invalid URLs and out-of-range PORT', () => {
    assert.throws(
      () => parseConfig({ ...validEnv, PUBLIC_URL: 'not-a-url', PORT: '0' }),
      (err: unknown) => {
        assert.ok(err instanceof ConfigError);
        assert.ok(err.issues.some((i) => i.key === 'PUBLIC_URL'));
        assert.ok(err.issues.some((i) => i.key === 'PORT'));
        return true;
      },
    );
  });

  it('refuses to boot when APP_ENV=production', () => {
    assert.throws(
      () => parseConfig({ ...validEnv, APP_ENV: 'production' }),
      (err: unknown) => {
        assert.ok(err instanceof ConfigError);
        assert.ok(err.issues.some((i) => i.key === 'APP_ENV'));
        return true;
      },
    );
  });
});
