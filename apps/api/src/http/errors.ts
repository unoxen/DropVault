import { ErrorCode, type ErrorBody } from '@dropvault/shared';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { isApiOrTestPath } from './paths.js';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;

  constructor(statusCode: number, code: ErrorCode, message: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function isPgBusyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const pgCode = (err as { code?: string }).code;
  if (pgCode === '55P03' || pgCode === '57014') {
    return true;
  }
  const message = (err as { message?: string }).message ?? '';
  return (
    message.includes('timeout exceeded when trying to connect') ||
    message.includes('Connection terminated due to connection timeout')
  );
}

function sendError(
  reply: FastifyReply,
  requestId: string,
  statusCode: number,
  code: ErrorCode,
  message: string,
): FastifyReply {
  reply.header('Cache-Control', 'no-store');
  const body: ErrorBody = { code, message, requestId };
  return reply.code(statusCode).send(body);
}

export function registerErrorHandlers(
  app: FastifyInstance,
  options: { spaFallback?: (req: FastifyRequest, reply: FastifyReply) => unknown } = {},
): void {
  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    if (err instanceof AppError) {
      return sendError(reply, req.id, err.statusCode, err.code, err.message);
    }

    if (err instanceof ZodError || (err as FastifyError).validation) {
      return sendError(reply, req.id, 400, ErrorCode.VALIDATION_FAILED, err.message);
    }

    const statusCode = (err as FastifyError).statusCode;
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      const code = statusCode === 404 ? ErrorCode.NOT_FOUND : ErrorCode.VALIDATION_FAILED;
      return sendError(reply, req.id, statusCode, code, err.message);
    }

    if (isPgBusyError(err)) {
      reply.header('Retry-After', '1');
      return sendError(reply, req.id, 503, ErrorCode.SERVER_BUSY, 'Server is busy, please retry');
    }

    req.log.error({ err }, 'Unhandled request error');
    return sendError(reply, req.id, 500, ErrorCode.INTERNAL, 'Internal server error');
  });

  app.setNotFoundHandler((req, reply) => {
    if (
      options.spaFallback &&
      req.method === 'GET' &&
      !isApiOrTestPath(req.url) &&
      req.headers.accept?.includes('text/html')
    ) {
      return options.spaFallback(req, reply);
    }

    return sendError(reply, req.id, 404, ErrorCode.NOT_FOUND, 'Not found');
  });
}
