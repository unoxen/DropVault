import { ErrorCode, type AuthUser, type UserRole } from '@dropvault/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { Clock } from '../clock.js';
import { AppError } from '../http/errors.js';
import { getPathname, isApiPath } from '../http/paths.js';
import { SESSION_COOKIE_NAME, resolveSession } from './sessions.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export function registerSessionHook(app: FastifyInstance, pool: pg.Pool, clock: Clock): void {
  app.decorateRequest('user', null);

  app.addHook('preHandler', async (req) => {
    const pathname = getPathname(req.url);
    if (!isApiPath(pathname)) {
      return;
    }
    if (
      pathname === '/api/health' ||
      pathname === '/api/games' ||
      pathname === '/api/webhooks/payments'
    ) {
      return;
    }

    const rawToken = req.cookies[SESSION_COOKIE_NAME];
    if (typeof rawToken === 'string' && rawToken.length > 0) {
      req.user = await resolveSession(pool, clock, rawToken);
    } else {
      req.user = null;
    }
  });
}

export async function requireAuth(req: FastifyRequest): Promise<void> {
  if (!req.user) {
    throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Authentication required');
  }
}

export function requireRole(role: UserRole) {
  return async function enforceRole(req: FastifyRequest): Promise<void> {
    if (!req.user) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Authentication required');
    }
    if (req.user.role !== role) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Insufficient permissions');
    }
  };
}
