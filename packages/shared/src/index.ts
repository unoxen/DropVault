import { z } from 'zod';

export const ErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  SERVER_BUSY: 'SERVER_BUSY',
  INTERNAL: 'INTERNAL',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const ErrorBody = z.object({
  code: z.enum([
    ErrorCode.VALIDATION_FAILED,
    ErrorCode.NOT_FOUND,
    ErrorCode.SERVER_BUSY,
    ErrorCode.INTERNAL,
  ]),
  message: z.string(),
  requestId: z.string(),
});

export type ErrorBody = z.infer<typeof ErrorBody>;

export const HealthResponse = z.object({
  status: z.enum(['ok', 'degraded']),
  db: z.enum(['up', 'down']),
  serverTime: z.string().datetime(),
  clockOffsetMs: z.number(),
  version: z.string(),
});

export type HealthResponse = z.infer<typeof HealthResponse>;
