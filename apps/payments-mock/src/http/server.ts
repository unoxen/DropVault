import { randomUUID } from 'node:crypto';
import type { Writable } from 'node:stream';
import Fastify, { type FastifyInstance } from 'fastify';
import type { PaymentsMockConfig } from '../config.js';
import { WebhookDispatcher } from '../dispatcher.js';
import { registerApiRoutes } from '../routes/api.js';
import { registerPayRoutes } from '../routes/pay.js';
import { MockStore } from '../state.js';
import { registerErrorHandlers } from './errors.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ServerOptions {
  loggerStream?: Writable;
  fetchFn?: typeof fetch;
  nowMs?: () => number;
}

export function buildServer(
  config: PaymentsMockConfig,
  options: ServerOptions = {},
): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-test-token"]',
        'req.headers["x-api-key"]',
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

  const store = new MockStore();
  const dispatcher = new WebhookDispatcher({
    config,
    store,
    logger: app.log,
    ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
    ...(options.nowMs ? { nowMs: options.nowMs } : {}),
  });

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
    if (reply.getHeader('cache-control') === undefined) {
      reply.header('Cache-Control', 'no-store');
    }
  });

  app.addHook('onClose', async () => {
    await dispatcher.close();
  });

  app.get('/health', async () => {
    return { status: 'ok' };
  });

  registerApiRoutes(app, { config, store, dispatcher });
  registerPayRoutes(app, { config, store, dispatcher });
  registerErrorHandlers(app);

  return app;
}
