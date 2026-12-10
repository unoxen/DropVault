import { randomUUID } from 'node:crypto';
import {
  CreateOfferRequest,
  ErrorCode,
  OfferStockResponse,
  OfferSummaryDto,
  StockType,
  UserRole,
} from '@dropvault/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole } from '../auth/middleware.js';
import type { Clock } from '../clock.js';
import { withTransaction } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { deriveDropState, mapOfferRowToSummary, type OfferRow } from './catalog.js';

const UuidParamSchema = z.string().uuid();

export function registerAdminRoutes(
  app: FastifyInstance,
  deps: { pool: pg.Pool; clock: Clock },
): void {
  const { pool, clock } = deps;
  const adminOnly = requireRole(UserRole.ADMIN);

  app.post('/api/admin/offers', { preHandler: adminOnly }, async (req, reply) => {
    const body = CreateOfferRequest.parse(req.body);
    const now = clock.now();
    const offerId = randomUUID();
    const opensAt = new Date(body.opensAt);
    const endsAt = new Date(body.endsAt);

    const createdRow = await withTransaction(pool, async (client) => {
      const gameRes = await client.query<{ id: string; slug: string; name: string }>(
        'SELECT id, slug, name FROM games WHERE id = $1',
        [body.gameId],
      );
      const game = gameRes.rows[0];
      if (!game) {
        throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Unknown gameId');
      }

      const insertRes = await client.query<Omit<OfferRow, 'game_slug' | 'game_name'>>(
        `INSERT INTO offers (
           id, game_id, title, description, category, price_cents, stock_type,
           total_stock, available_count, reserved_count, sold_count,
           per_player_limit, opens_at, ends_at, created_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, 0, 0, $9, $10, $11, $12)
         RETURNING id, game_id, title, description, category, price_cents, stock_type,
                   total_stock, available_count, reserved_count, sold_count,
                   per_player_limit, opens_at, ends_at`,
        [
          offerId,
          body.gameId,
          body.title,
          body.description,
          body.category,
          body.priceCents,
          body.stockType,
          body.totalStock,
          body.perPlayerLimit,
          opensAt,
          endsAt,
          now,
        ],
      );

      if (body.stockType === StockType.NUMBERED) {
        await client.query(
          `INSERT INTO units (offer_id, serial, status, order_id)
           SELECT $1, gs, 'available'::unit_status, NULL
           FROM generate_series(1, $2::int) AS gs`,
          [offerId, body.totalStock],
        );
      }

      return {
        ...insertRes.rows[0]!,
        game_slug: game.slug,
        game_name: game.name,
      };
    });

    req.log.info(
      {
        event: 'admin.offer_created',
        offerId,
        gameId: body.gameId,
        stockType: body.stockType,
        totalStock: body.totalStock,
        actorId: req.user!.id,
      },
      'Admin created offer',
    );

    const payload: OfferSummaryDto = mapOfferRowToSummary(createdRow, now);
    return reply.code(201).send(payload);
  });

  app.get<{ Params: { id: string } }>(
    '/api/admin/offers/:id/stock',
    { preHandler: adminOnly },
    async (req, reply) => {
      const offerId = UuidParamSchema.parse(req.params.id);
      const now = clock.now();

      const res = await pool.query<{
        id: string;
        stock_type: StockType;
        total_stock: number;
        available_count: number;
        reserved_count: number;
        sold_count: number;
        opens_at: Date;
        ends_at: Date;
      }>(
        `SELECT id, stock_type, total_stock, available_count, reserved_count, sold_count, opens_at, ends_at
         FROM offers
         WHERE id = $1`,
        [offerId],
      );

      const row = res.rows[0];
      if (!row) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Offer not found');
      }

      const payload: OfferStockResponse = {
        offerId: row.id,
        stockType: row.stock_type,
        total: row.total_stock,
        available: row.available_count,
        reserved: row.reserved_count,
        sold: row.sold_count,
        dropState: deriveDropState(
          {
            opensAt: row.opens_at,
            endsAt: row.ends_at,
            availableCount: row.available_count,
          },
          now,
        ),
        serverTime: now.toISOString(),
      };
      return reply.code(200).send(payload);
    },
  );
}
