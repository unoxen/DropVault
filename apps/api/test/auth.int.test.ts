import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Writable } from 'node:stream';
import { AuthResponse, ErrorBody, ErrorCode } from '@dropvault/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE_NAME, hashSessionToken } from '../src/auth/sessions.js';
import { ControllableClock, type Clock } from '../src/clock.js';
import type { AppConfig } from '../src/config.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPool } from '../src/db/pool.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer } from '../src/http/server.js';

const databaseUrl = process.env.DATABASE_URL;
const requireDb = process.env.CI === 'true' || process.env.REQUIRE_DB === 'true';

if (!databaseUrl && requireDb) {
  throw new Error('auth.int.test.ts requires DATABASE_URL when CI=true or REQUIRE_DB=true');
}

function makeConfig(dbUrl: string, overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    APP_ENV: 'local',
    PORT: 3000,
    DATABASE_URL: dbUrl,
    DB_POOL_MAX: 5,
    LOG_LEVEL: 'silent',
    PUBLIC_APP_URL: 'http://localhost:5173',
    PAYMENTS_PUBLIC_URL: 'http://localhost:4000',
    PAYMENTS_INTERNAL_URL: 'http://localhost:4000',
    WEBHOOK_SECRET: 'a'.repeat(32),
    PROVIDER_API_KEY: 'b'.repeat(32),
    TEST_CONTROLS: true,
    TEST_CONTROL_TOKEN: 'c'.repeat(32),
    RESERVATION_TTL_SECONDS: 420,
    GIFT_CLAIM_TTL_HOURS: 72,
    SESSION_TTL_HOURS: 24,
    ...overrides,
  };
}

describe.skipIf(!databaseUrl)('Auth & session integration', () => {
  const suffix = randomUUID().replace(/-/g, '');
  const dbName = `dropvault_auth_${suffix}`;
  const migrationsDir = path.resolve(import.meta.dirname, '../../../db/migrations');
  let adminPool: pg.Pool;
  let pool: pg.Pool;
  let dbUrl: string;

  beforeAll(async () => {
    adminPool = new pg.Pool({ connectionString: databaseUrl });
    await adminPool.query(`CREATE DATABASE "${dbName}"`);
    const url = new URL(databaseUrl!);
    url.pathname = `/${dbName}`;
    dbUrl = url.toString();

    pool = createPool({ DATABASE_URL: dbUrl, DB_POOL_MAX: 5 });
    await runMigrations(pool, migrationsDir);
    await seedDatabase(pool, new ControllableClock());
  });

  afterAll(async () => {
    await pool?.end().catch(() => {});
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
      await adminPool.end().catch(() => {});
    }
  });

  it('logs in player1, stores sha256 hash using Clock, resolves /me, expires at exact boundary, and deletes session on logout', async () => {
    let fixedNowMs = new Date('2027-01-15T12:00:00.000Z').getTime();
    const baseMs = fixedNowMs;
    const clock: Clock = {
      now: () => new Date(fixedNowMs),
      offsetMs: () => fixedNowMs - baseMs,
    };

    const logChunks: string[] = [];
    const loggerStream = new Writable({
      write(chunk, _enc, cb) {
        logChunks.push(String(chunk));
        cb();
      },
    });

    const app = buildServer({
      config: makeConfig(dbUrl, { LOG_LEVEL: 'info' }),
      pool,
      clock,
      version: '0.1.0',
      loggerStream,
    });

    try {
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'player1', password: 'player1234' },
      });
      expect(loginRes.statusCode).toBe(200);
      const loginBody = AuthResponse.parse(loginRes.json());
      expect(loginBody.user.username).toBe('player1');
      expect(loginBody.user.role).toBe('player');

      const setCookie = loginRes.headers['set-cookie'];
      const cookieStr = Array.isArray(setCookie) ? setCookie[0]! : String(setCookie);
      expect(cookieStr).toContain(`${SESSION_COOKIE_NAME}=`);
      expect(cookieStr).toContain('HttpOnly');
      expect(cookieStr).toContain('SameSite=Lax');
      expect(cookieStr).toContain('Path=/');

      const rawToken = cookieStr.split(';')[0]!.split('=')[1]!;
      expect(rawToken.length).toBeGreaterThan(20);

      // Verify persisted session stores sha256(rawToken) (not plaintext) and uses Clock for expires_at
      const expectedHash = hashSessionToken(rawToken);
      const sessionRows = (
        await pool.query<{ token_hash: Buffer; user_id: string; expires_at: Date }>(
          'SELECT token_hash, user_id, expires_at FROM sessions WHERE token_hash = $1',
          [expectedHash],
        )
      ).rows;
      expect(sessionRows).toHaveLength(1);
      expect(sessionRows[0]!.user_id).toBe(loginBody.user.id);
      expect(sessionRows[0]!.token_hash.equals(Buffer.from(rawToken, 'utf8'))).toBe(false);
      expect(sessionRows[0]!.expires_at.getTime()).toBe(baseMs + 24 * 3_600_000);

      // /me valid 1ms before expiry
      fixedNowMs = baseMs + 24 * 3_600_000 - 1;
      const meRes = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        cookies: { [SESSION_COOKIE_NAME]: rawToken },
      });
      expect(meRes.statusCode).toBe(200);
      expect(AuthResponse.parse(meRes.json()).user.id).toBe(loginBody.user.id);

      // /me rejected at exact expires_at boundary (s.expires_at > $2)
      fixedNowMs = baseMs + 24 * 3_600_000;
      const expiredMeRes = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        cookies: { [SESSION_COOKIE_NAME]: rawToken },
      });
      expect(expiredMeRes.statusCode).toBe(401);
      expect(ErrorBody.parse(expiredMeRes.json()).code).toBe(ErrorCode.UNAUTHORIZED);

      // Rewind clock so session is valid again, then logout and assert DB row deletion
      fixedNowMs = baseMs;
      const logoutRes = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        cookies: { [SESSION_COOKIE_NAME]: rawToken },
      });
      expect(logoutRes.statusCode).toBe(204);
      const logoutCookie = String(logoutRes.headers['set-cookie']);
      expect(logoutCookie).toContain(`${SESSION_COOKIE_NAME}=;`);

      const remainingSessions = (
        await pool.query<{ cnt: number }>(
          'SELECT COUNT(*)::int AS cnt FROM sessions WHERE token_hash = $1',
          [expectedHash],
        )
      ).rows[0]!.cnt;
      expect(remainingSessions).toBe(0);

      // Reusing logged-out cookie returns 401
      const afterLogoutRes = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        cookies: { [SESSION_COOKIE_NAME]: rawToken },
      });
      expect(afterLogoutRes.statusCode).toBe(401);
      expect(ErrorBody.parse(afterLogoutRes.json()).code).toBe(ErrorCode.UNAUTHORIZED);

      // Pino redaction: neither password nor raw session token appears in logs
      const logs = logChunks.join('');
      expect(logs).not.toContain('player1234');
      expect(logs).not.toContain(rawToken);
    } finally {
      await app.close();
    }
  });

  it('rejects wrong password and unknown username identically with 401 INVALID_CREDENTIALS', async () => {
    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock: new ControllableClock(),
      version: '0.1.0',
    });

    try {
      const wrongPass = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'player1', password: 'wrong-password' },
      });
      expect(wrongPass.statusCode).toBe(401);
      expect(wrongPass.headers['set-cookie']).toBeUndefined();
      const wrongPassBody = ErrorBody.parse(wrongPass.json());
      expect(wrongPassBody.code).toBe(ErrorCode.INVALID_CREDENTIALS);

      const unknownUser = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'nonexistent_user', password: 'wrong-password' },
      });
      expect(unknownUser.statusCode).toBe(401);
      expect(unknownUser.headers['set-cookie']).toBeUndefined();
      const unknownUserBody = ErrorBody.parse(unknownUser.json());
      expect(unknownUserBody.code).toBe(ErrorCode.INVALID_CREDENTIALS);
      expect(unknownUserBody.message).toBe(wrongPassBody.message);
    } finally {
      await app.close();
    }
  });

  it('returns 401 UNAUTHORIZED for /api/auth/me without cookie or with bogus cookie', async () => {
    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock: new ControllableClock(),
      version: '0.1.0',
    });

    try {
      const noCookie = await app.inject({ method: 'GET', url: '/api/auth/me' });
      expect(noCookie.statusCode).toBe(401);
      expect(ErrorBody.parse(noCookie.json()).code).toBe(ErrorCode.UNAUTHORIZED);

      const bogusCookie = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        cookies: { [SESSION_COOKIE_NAME]: 'bogus-token-value' },
      });
      expect(bogusCookie.statusCode).toBe(401);
      expect(ErrorBody.parse(bogusCookie.json()).code).toBe(ErrorCode.UNAUTHORIZED);
    } finally {
      await app.close();
    }
  });

  it('validates login payload, supports idempotent logout without cookie, and sets Secure cookie for https', async () => {
    const app = buildServer({
      config: makeConfig(dbUrl, { PUBLIC_APP_URL: 'https://dropvault.example.com' }),
      pool,
      clock: new ControllableClock(),
      version: '0.1.0',
    });

    try {
      const emptyLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: '   ', password: '' },
      });
      expect(emptyLogin.statusCode).toBe(400);
      expect(ErrorBody.parse(emptyLogin.json()).code).toBe(ErrorCode.VALIDATION_FAILED);

      const anonLogout = await app.inject({ method: 'POST', url: '/api/auth/logout' });
      expect(anonLogout.statusCode).toBe(204);

      const httpsLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'player1', password: 'player1234' },
      });
      expect(httpsLogin.statusCode).toBe(200);
      const cookieStr = String(httpsLogin.headers['set-cookie']);
      expect(cookieStr).toContain('Secure');
      expect(cookieStr).toContain('HttpOnly');
    } finally {
      await app.close();
    }

    // Production env must enforce Secure even if PUBLIC_APP_URL is http://
    const prodApp = buildServer({
      config: makeConfig(dbUrl, {
        APP_ENV: 'production',
        TEST_CONTROLS: false,
        PUBLIC_APP_URL: 'http://dropvault.internal',
      }),
      pool,
      clock: new ControllableClock(),
      version: '0.1.0',
    });

    try {
      const prodLogin = await prodApp.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'player1', password: 'player1234' },
      });
      expect(prodLogin.statusCode).toBe(200);
      const prodCookie = String(prodLogin.headers['set-cookie']);
      expect(prodCookie).toContain('Secure');
      expect(prodCookie).toContain('HttpOnly');
    } finally {
      await prodApp.close();
    }
  });

  it('revokes prior session when logging in again with an existing session cookie', async () => {
    const app = buildServer({
      config: makeConfig(dbUrl),
      pool,
      clock: new ControllableClock(),
      version: '0.1.0',
    });

    try {
      const adminLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'admin', password: 'admin1234' },
      });
      expect(adminLogin.statusCode).toBe(200);
      const adminCookieStr = String(adminLogin.headers['set-cookie']);
      const adminToken = adminCookieStr.split(';')[0]!.split('=')[1]!;
      const adminHash = hashSessionToken(adminToken);

      const adminMe = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        cookies: { [SESSION_COOKIE_NAME]: adminToken },
      });
      expect(adminMe.statusCode).toBe(200);
      expect(AuthResponse.parse(adminMe.json()).user.username).toBe('admin');

      // A failed login attempt with an existing cookie must NOT revoke the valid session
      const failedRelogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        cookies: { [SESSION_COOKIE_NAME]: adminToken },
        payload: { username: 'player1', password: 'wrong-password' },
      });
      expect(failedRelogin.statusCode).toBe(401);
      const adminStillValid = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        cookies: { [SESSION_COOKIE_NAME]: adminToken },
      });
      expect(adminStillValid.statusCode).toBe(200);

      const playerLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        cookies: { [SESSION_COOKIE_NAME]: adminToken },
        payload: { username: 'player1', password: 'player1234' },
      });
      expect(playerLogin.statusCode).toBe(200);
      const playerCookieStr = String(playerLogin.headers['set-cookie']);
      const playerToken = playerCookieStr.split(';')[0]!.split('=')[1]!;

      const playerMe = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        cookies: { [SESSION_COOKIE_NAME]: playerToken },
      });
      expect(playerMe.statusCode).toBe(200);
      expect(AuthResponse.parse(playerMe.json()).user.username).toBe('player1');

      const oldAdminMe = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        cookies: { [SESSION_COOKIE_NAME]: adminToken },
      });
      expect(oldAdminMe.statusCode).toBe(401);
      expect(ErrorBody.parse(oldAdminMe.json()).code).toBe(ErrorCode.UNAUTHORIZED);

      const remainingOldRows = (
        await pool.query<{ cnt: number }>(
          'SELECT COUNT(*)::int AS cnt FROM sessions WHERE token_hash = $1',
          [adminHash],
        )
      ).rows[0]!.cnt;
      expect(remainingOldRows).toBe(0);
    } finally {
      await app.close();
    }
  });
});
