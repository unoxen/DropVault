import { AuthResponse, ErrorCode, LoginRequest, type UserRole } from '@dropvault/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { requireAuth } from '../auth/middleware.js';
import { verifyPassword } from '../auth/password.js';
import { SESSION_COOKIE_NAME, createSession, deleteSession } from '../auth/sessions.js';
import type { Clock } from '../clock.js';
import type { AppConfig } from '../config.js';
import { AppError } from '../http/errors.js';

// Valid scrypt hash used when username is not found so response timing stays uniform.
const DUMMY_SCRYPT_HASH = `scrypt$16384$8$1$${'0'.repeat(32)}$${'0'.repeat(128)}`;

interface UserLoginRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  role: UserRole;
}

function cookieOptions(config: AppConfig) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: config.APP_ENV === 'production' || config.PUBLIC_APP_URL.startsWith('https://'),
    maxAge: config.SESSION_TTL_HOURS * 3600,
  };
}

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: { pool: pg.Pool; clock: Clock; config: AppConfig },
): void {
  const { pool, clock, config } = deps;

  app.post('/api/auth/login', async (req, reply) => {
    const body = LoginRequest.parse(req.body);

    const res = await pool.query<UserLoginRow>(
      `SELECT id, username, display_name, password_hash, role
       FROM users
       WHERE username = $1`,
      [body.username],
    );

    const row = res.rows[0];
    if (!row) {
      await verifyPassword(body.password, DUMMY_SCRYPT_HASH);
      throw new AppError(401, ErrorCode.INVALID_CREDENTIALS, 'Invalid username or password');
    }

    const passwordOk = await verifyPassword(body.password, row.password_hash);
    if (!passwordOk) {
      throw new AppError(401, ErrorCode.INVALID_CREDENTIALS, 'Invalid username or password');
    }

    const previousToken = req.cookies[SESSION_COOKIE_NAME];
    if (typeof previousToken === 'string' && previousToken.length > 0) {
      await deleteSession(pool, previousToken);
    }

    const { rawToken } = await createSession(pool, clock, row.id, config.SESSION_TTL_HOURS);
    reply.setCookie(SESSION_COOKIE_NAME, rawToken, cookieOptions(config));

    req.log.info({ event: 'auth.login', userId: row.id, role: row.role }, 'User logged in');

    const payload: AuthResponse = {
      user: {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
      },
    };
    return reply.code(200).send(payload);
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const rawToken = req.cookies[SESSION_COOKIE_NAME];
    if (typeof rawToken === 'string' && rawToken.length > 0) {
      await deleteSession(pool, rawToken);
    }

    const { maxAge: _, ...clearOpts } = cookieOptions(config);
    reply.clearCookie(SESSION_COOKIE_NAME, clearOpts);
    return reply.code(204).send();
  });

  app.get('/api/auth/me', { preHandler: requireAuth }, async (req, reply) => {
    const payload: AuthResponse = { user: req.user! };
    return reply.code(200).send(payload);
  });
}
