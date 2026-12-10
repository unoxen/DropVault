import { randomUUID } from 'node:crypto';
import type { Writable } from 'node:stream';
import Fastify, { type FastifyInstance } from 'fastify';
import type { PaymentsMockConfig } from '../config.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildServer(
  config: PaymentsMockConfig,
  options: { loggerStream?: Writable } = {},
): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-test-token"]',
        '*.password',
      ],
      ...(options.loggerStream
        ? { stream: options.loggerStream }
        : process.stdout.isTTY
          ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
          : {}),
    },
    genReqId: (req) => {
      const raw = req.headers['x-request-id'];
      const candidate = Array.isArray(raw) ? raw[0] : raw;
      return candidate && UUID_RE.test(candidate) ? candidate : randomUUID();
    },
  });

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
  });

  app.get('/health', async () => {
    return { status: 'ok' };
  });

  return app;
}
