import { createHash, randomBytes } from 'node:crypto';
import type { AuthUser, UserRole } from '@dropvault/shared';
import type pg from 'pg';
import type { Clock } from '../clock.js';

export const SESSION_COOKIE_NAME = 'dv_session';

export function hashSessionToken(rawToken: string): Buffer {
  return createHash('sha256').update(rawToken, 'utf8').digest();
}

export async function createSession(
  pool: pg.Pool,
  clock: Clock,
  userId: string,
  ttlHours: number,
): Promise<{ rawToken: string; expiresAt: Date }> {
  const now = clock.now();
  const rawToken = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + ttlHours * 3_600_000);
  const tokenHash = hashSessionToken(rawToken);

  await pool.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, $3)`,
    [tokenHash, userId, expiresAt],
  );

  return { rawToken, expiresAt };
}

interface SessionUserRow {
  id: string;
  username: string;
  display_name: string;
  role: UserRole;
}

export async function resolveSession(
  pool: pg.Pool,
  clock: Clock,
  rawToken: string,
): Promise<AuthUser | null> {
  const now = clock.now();
  const tokenHash = hashSessionToken(rawToken);

  const res = await pool.query<SessionUserRow>(
    `SELECT u.id, u.username, u.display_name, u.role
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > $2`,
    [tokenHash, now],
  );

  const row = res.rows[0];
  if (!row) return null;

  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
  };
}

export async function deleteSession(pool: pg.Pool, rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
}
