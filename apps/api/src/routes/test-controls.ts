import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  ErrorCode,
  TestClockAdvanceRequest,
  TestClockAdvanceResponse,
  TestClockResponse,
  TestCreatePlayersRequest,
  TestCreatePlayersResponse,
  UserRole,
  type OfferInvariantsResponse,
  type TestCreatedPlayerDto,
} from '@dropvault/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { SESSION_COOKIE_NAME, hashSessionToken } from '../auth/sessions.js';
import type { ControllableClock } from '../clock.js';
import type { AppConfig } from '../config.js';
import { withTransaction } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import type { ReservationSweeper } from '../jobs/sweeper.js';
import { computeOfferInvariants } from '../services/invariants.js';

const UuidSchema = z.string().uuid();

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function registerTestControlRoutes(
  app: FastifyInstance,
  deps: {
    pool: pg.Pool;
    clock: ControllableClock;
    config: AppConfig;
    sweeper: ReservationSweeper;
  },
): void {
  const { pool, clock, config, sweeper } = deps;
  const expectedTokenDigest = sha256(config.TEST_CONTROL_TOKEN!);

  const verifyTestToken = async (req: FastifyRequest): Promise<void> => {
    const rawHeader = req.headers['x-test-token'];
    const provided = typeof rawHeader === 'string' ? rawHeader : '';
    if (!provided || !timingSafeEqual(sha256(provided), expectedTokenDigest)) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Invalid test control token');
    }
  };

  app.get('/__test/clock', { preHandler: verifyTestToken }, async (_req, reply) => {
    const now = clock.now();
    const payload: TestClockResponse = {
      serverTime: now.toISOString(),
      nowMs: now.getTime(),
      offsetMs: clock.offsetMs(),
    };
    return reply.code(200).send(payload);
  });

  app.post('/__test/clock/advance', { preHandler: verifyTestToken }, async (req, reply) => {
    const body = TestClockAdvanceRequest.parse(req.body);
    clock.advance(body.ms);
    const now = clock.now();

    req.log.warn(
      {
        event: 'test.clock_advanced',
        advanceMs: body.ms,
        offsetMs: clock.offsetMs(),
        serverTime: now.toISOString(),
      },
      'Test clock advanced',
    );

    const sweep = await sweeper.sweepNow();

    const payload: TestClockAdvanceResponse = {
      serverTime: now.toISOString(),
      nowMs: now.getTime(),
      offsetMs: clock.offsetMs(),
      expiredCount: sweep.expiredCount,
    };
    return reply.code(200).send(payload);
  });

  app.post('/__test/clock/reset', { preHandler: verifyTestToken }, async (req, reply) => {
    clock.reset();
    const now = clock.now();

    req.log.warn(
      {
        event: 'test.clock_reset',
        offsetMs: 0,
        serverTime: now.toISOString(),
      },
      'Test clock reset',
    );

    const payload: TestClockResponse = {
      serverTime: now.toISOString(),
      nowMs: now.getTime(),
      offsetMs: 0,
    };
    return reply.code(200).send(payload);
  });

  app.post('/__test/players', { preHandler: verifyTestToken }, async (req, reply) => {
    const body = TestCreatePlayersRequest.parse(req.body);
    const now = clock.now();
    const prefix = body.prefix ?? 'load';
    const shortRun = randomBytes(4).toString('hex');
    const expiresAt = new Date(now.getTime() + config.SESSION_TTL_HOURS * 3_600_000);

    const userIds: string[] = [];
    const usernames: string[] = [];
    const displayNames: string[] = [];
    const passwordHashes: string[] = [];
    const roles: UserRole[] = [];
    const tokenHashes: Buffer[] = [];
    const expiresList: string[] = [];
    const players: TestCreatedPlayerDto[] = [];

    for (let i = 0; i < body.count; i++) {
      const id = randomUUID();
      const username = `${prefix}_${shortRun}_${i}`;
      const displayName = `Test ${prefix} ${i}`;
      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = hashSessionToken(rawToken);

      userIds.push(id);
      usernames.push(username);
      displayNames.push(displayName);
      passwordHashes.push('!ephemeral_test_user');
      roles.push(UserRole.PLAYER);
      tokenHashes.push(tokenHash);
      expiresList.push(expiresAt.toISOString());

      players.push({
        id,
        username,
        displayName,
        cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
      });
    }

    await withTransaction(pool, async (client) => {
      await client.query(
        `INSERT INTO users (id, username, display_name, password_hash, role)
         SELECT * FROM UNNEST($1::uuid[], $2::text[], $3::text[], $4::text[], $5::user_role[])`,
        [userIds, usernames, displayNames, passwordHashes, roles],
      );
      await client.query(
        `INSERT INTO sessions (token_hash, user_id, expires_at)
         SELECT * FROM UNNEST($1::bytea[], $2::uuid[], $3::timestamptz[])`,
        [tokenHashes, userIds, expiresList],
      );
    });

    const payload: TestCreatePlayersResponse = { players };
    return reply.code(201).send(payload);
  });

  app.get<{ Params: { offerId: string } }>(
    '/__test/invariants/:offerId',
    { preHandler: verifyTestToken },
    async (req, reply) => {
      const offerId = UuidSchema.parse(req.params.offerId);
      const invariants: OfferInvariantsResponse | null = await computeOfferInvariants(
        pool,
        offerId,
      );
      if (!invariants) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Offer not found');
      }
      return reply.code(200).send(invariants);
    },
  );
}
