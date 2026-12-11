import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { Writable } from 'node:stream';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { HealthResponse } from '@dropvault/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';
import { registerSessionHook } from '../auth/middleware.js';
import { ControllableClock, type Clock } from '../clock.js';
import type { AppConfig } from '../config.js';
import {
  HttpRefundProviderClient,
  RefundWorker,
  type RefundProviderClient,
} from '../jobs/refunds.js';
import { ReservationSweeper } from '../jobs/sweeper.js';
import { registerAdminRoutes } from '../routes/admin.js';
import { registerAuthRoutes } from '../routes/auth.js';
import { registerCatalogRoutes } from '../routes/catalog.js';
import { registerInventoryRoutes } from '../routes/inventory.js';
import { registerOrderRoutes } from '../routes/orders.js';
import { registerTestControlRoutes } from '../routes/test-controls.js';
import { registerWebhookRoutes } from '../routes/webhooks.js';
import { registerErrorHandlers } from './errors.js';
import { isApiOrTestPath } from './paths.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ServerDeps {
  config: AppConfig;
  pool: pg.Pool;
  clock: Clock;
  version: string;
  loggerStream?: Writable;
  refundProvider?: RefundProviderClient;
}

export interface ServerWorkers {
  sweeper: ReservationSweeper;
  refundWorker: RefundWorker;
}

const serverWorkersMap = new WeakMap<FastifyInstance, ServerWorkers>();

export function getServerWorkers(app: FastifyInstance): ServerWorkers | undefined {
  return serverWorkersMap.get(app);
}

function scrubGiftUrl(url: string | undefined): string | undefined {
  if (typeof url !== 'string') return url;
  return url
    .replace(/\/gift\/[^/?#]+/g, '/gift/[REDACTED]')
    .replace(/%2[fF]gift%2[fF][^/?#&]+/g, '%2Fgift%2F[REDACTED]');
}

export function buildServer(deps: ServerDeps): FastifyInstance {
  const { config, pool, clock, version, loggerStream } = deps;

  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers.referer',
        'req.headers["x-test-token"]',
        'req.headers["x-api-key"]',
        'res.headers["set-cookie"]',
        '*.password',
      ],
      serializers: {
        // Scrub raw 256-bit gift bearer tokens from HTTP access logs while matching Fastify's default fields.
        req(req): Record<string, unknown> {
          const raw = req as {
            method?: string;
            url?: string;
            host?: string;
            hostname?: string;
            ip?: string;
            remoteAddress?: string;
            remotePort?: number;
            socket?: { remotePort?: number };
            headers?: Record<string, unknown>;
          };
          if (raw.method === undefined && raw.url === undefined) {
            return raw.headers !== undefined ? { headers: raw.headers } : {};
          }
          return {
            method: raw.method,
            url: scrubGiftUrl(raw.url),
            host: raw.host ?? raw.hostname,
            remoteAddress: raw.ip ?? raw.remoteAddress,
            remotePort: raw.socket?.remotePort ?? raw.remotePort,
          };
        },
      },
      ...(loggerStream
        ? { stream: loggerStream }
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

  const sweeper = new ReservationSweeper({ pool, clock, logger: app.log });
  const refundProvider =
    deps.refundProvider ??
    new HttpRefundProviderClient({
      baseUrl: config.PAYMENTS_INTERNAL_URL,
      apiKey: config.PROVIDER_API_KEY,
    });
  const refundWorker = new RefundWorker({
    pool,
    clock,
    provider: refundProvider,
    logger: app.log,
  });
  serverWorkersMap.set(app, { sweeper, refundWorker });

  app.addHook('onClose', async () => {
    await sweeper.stop();
    await refundWorker.stop();
  });

  app.register(fastifyCookie);

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
    if (isApiOrTestPath(req.url) && reply.getHeader('cache-control') === undefined) {
      reply.header('Cache-Control', 'no-store');
    }
  });

  registerSessionHook(app, pool, clock);
  registerAuthRoutes(app, { pool, clock, config });
  registerCatalogRoutes(app, { pool, clock });
  registerInventoryRoutes(app, { pool, clock, config });
  registerOrderRoutes(app, { pool, clock });
  registerWebhookRoutes(app, { pool, clock, config, refundWorker });
  registerAdminRoutes(app, { pool, clock });
  if (config.TEST_CONTROLS && clock instanceof ControllableClock) {
    registerTestControlRoutes(app, { pool, clock, config, sweeper });
  }

  app.get('/api/health', async (req, reply) => {
    const serverTime = clock.now().toISOString();
    const clockOffsetMs = clock.offsetMs();

    try {
      await pool.query('SELECT 1');
      const body: HealthResponse = {
        status: 'ok',
        db: 'up',
        serverTime,
        clockOffsetMs,
        version,
      };
      return reply.code(200).send(body);
    } catch (err) {
      req.log.warn({ err }, 'Health check DB query failed');
      const body: HealthResponse = {
        status: 'degraded',
        db: 'down',
        serverTime,
        clockOffsetMs,
        version,
      };
      return reply.code(503).send(body);
    }
  });

  if (config.WEB_DIST_DIR) {
    const resolvedRoot = path.resolve(config.WEB_DIST_DIR);
    let webRoot = resolvedRoot;
    try {
      webRoot = realpathSync(resolvedRoot);
    } catch {
      webRoot = resolvedRoot;
    }
    const assetsPrefix = `assets${path.sep}`;

    app.register(fastifyStatic, {
      root: webRoot,
      wildcard: false,
      // Disable default `public, max-age=0` header which @fastify/static applies after setHeaders.
      cacheControl: false,
      setHeaders: (res, filePath) => {
        const rel = path.relative(webRoot, filePath);
        if (rel.startsWith(assetsPrefix)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (path.basename(filePath) === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    });

    registerErrorHandlers(app, {
      spaFallback: (req, reply) => {
        reply.header('Cache-Control', 'no-cache');
        const pathname = req.url.split('?', 1)[0];
        if (pathname === '/gift' || pathname?.startsWith('/gift/')) {
          reply.header('Referrer-Policy', 'no-referrer');
        }
        return reply.sendFile('index.html');
      },
    });
  } else {
    registerErrorHandlers(app);
  }

  return app;
}
