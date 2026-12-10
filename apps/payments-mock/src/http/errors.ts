import { ErrorCode, type ErrorBody } from '@dropvault/shared';
import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import { ZodError } from 'zod';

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

export function registerErrorHandlers(app: FastifyInstance): void {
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

    req.log.error({ err }, 'Unhandled request error');
    return sendError(reply, req.id, 500, ErrorCode.INTERNAL, 'Internal server error');
  });

  app.setNotFoundHandler((req, reply) => {
    return sendError(reply, req.id, 404, ErrorCode.NOT_FOUND, 'Not found');
  });
}
