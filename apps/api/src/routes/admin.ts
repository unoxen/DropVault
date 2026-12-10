import { randomUUID } from 'node:crypto';
import {
  AdminOrderDto,
  AdminOrdersQuery,
  AdminOrdersResponse,
  AdminWebhookEventDto,
  CreateOfferRequest,
  ErrorCode,
  OfferStockResponse,
  OfferSummaryDto,
  OrderStatus,
  PayStatus,
  StockType,
  UserRole,
  WebhookEventResult,
} from '@dropvault/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole } from '../auth/middleware.js';
import type { Clock } from '../clock.js';
import { withTransaction } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { computeOfferInvariants } from '../services/invariants.js';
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

      const invariants = await computeOfferInvariants(pool, offerId);
      if (!invariants) {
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
        reconcile: {
          ok: invariants.ok,
          diffs: invariants.diffs,
        },
        serverTime: now.toISOString(),
      };
      return reply.code(200).send(payload);
    },
  );

  app.get('/api/admin/orders', { preHandler: adminOnly }, async (req, reply) => {
    const query = AdminOrdersQuery.parse(req.query);
    const now = clock.now();

    const params: unknown[] = [];
    const addParam = (value: unknown): string => {
      params.push(value);
      return `$${params.length}`;
    };

    const conditions: string[] = [];
    if (query.offerId !== undefined) {
      const p = addParam(query.offerId);
      conditions.push(`o.offer_id = ${p}`);
    }
    if (query.status !== undefined) {
      const p = addParam(query.status);
      conditions.push(`o.status = ${p}::order_status`);
    }
    if (query.paymentStatus !== undefined) {
      const p = addParam(query.paymentStatus);
      conditions.push(`p.status = ${p}::pay_status`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM orders o
       LEFT JOIN payments p ON p.order_id = o.id
       ${whereSql}`,
      params,
    );
    const total = countRes.rows[0]?.total ?? 0;

    const offset = (query.page - 1) * query.pageSize;
    const limitParam = addParam(query.pageSize);
    const offsetParam = addParam(offset);

    const listRes = await pool.query<{
      id: string;
      offer_id: string;
      offer_title: string;
      buyer_id: string;
      buyer_username: string;
      buyer_display_name: string;
      recipient_id: string;
      recipient_username: string;
      recipient_display_name: string;
      quantity: number;
      serials: number[] | null;
      amount_cents: number;
      status: OrderStatus;
      created_at: Date;
      expires_at: Date;
      confirmed_at: Date | null;
      receipt_id: string | null;
      payment_id: string | null;
      payment_status: PayStatus | null;
      payment_amount_cents: number | null;
      payment_refund_ref: string | null;
      payment_created_at: Date | null;
      payment_updated_at: Date | null;
    }>(
      `SELECT
         o.id, o.offer_id, off.title AS offer_title,
         o.buyer_id, buyer.username AS buyer_username, buyer.display_name AS buyer_display_name,
         o.recipient_id, recip.username AS recipient_username, recip.display_name AS recipient_display_name,
         o.quantity, o.serials, o.amount_cents, o.status,
         o.created_at, o.expires_at, o.confirmed_at, o.receipt_id,
         p.id AS payment_id, p.status AS payment_status, p.amount_cents AS payment_amount_cents,
         p.refund_ref AS payment_refund_ref, p.created_at AS payment_created_at, p.updated_at AS payment_updated_at
       FROM orders o
       JOIN offers off ON off.id = o.offer_id
       JOIN users buyer ON buyer.id = o.buyer_id
       JOIN users recip ON recip.id = o.recipient_id
       LEFT JOIN payments p ON p.order_id = o.id
       ${whereSql}
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params,
    );

    const paymentIds = listRes.rows
      .map((r) => r.payment_id)
      .filter((id): id is string => id !== null);

    const eventsByPayment = new Map<string, AdminWebhookEventDto[]>();
    if (paymentIds.length > 0) {
      const eventsRes = await pool.query<{
        id: string;
        payment_id: string;
        provider_event_id: string;
        event_type: string;
        received_at: Date;
        result: WebhookEventResult;
      }>(
        `SELECT id::text, payment_id, provider_event_id, event_type, received_at, result
         FROM webhook_events
         WHERE payment_id = ANY($1::uuid[])
         ORDER BY received_at ASC, id ASC`,
        [paymentIds],
      );

      for (const ev of eventsRes.rows) {
        const list = eventsByPayment.get(ev.payment_id) ?? [];
        list.push({
          id: ev.id,
          providerEventId: ev.provider_event_id,
          eventType: ev.event_type,
          receivedAt: ev.received_at.toISOString(),
          result: ev.result,
        });
        eventsByPayment.set(ev.payment_id, list);
      }
    }

    const items: AdminOrderDto[] = listRes.rows.map((row) => {
      const refundedLate =
        row.status !== OrderStatus.CONFIRMED &&
        (row.payment_status === PayStatus.REFUND_PENDING ||
          row.payment_status === PayStatus.REFUNDED);

      return {
        id: row.id,
        offerId: row.offer_id,
        offerTitle: row.offer_title,
        buyer: {
          id: row.buyer_id,
          username: row.buyer_username,
          displayName: row.buyer_display_name,
        },
        recipient: {
          id: row.recipient_id,
          username: row.recipient_username,
          displayName: row.recipient_display_name,
        },
        isGift: row.buyer_id !== row.recipient_id,
        quantity: row.quantity,
        serials: row.serials,
        amountCents: row.amount_cents,
        status: row.status,
        createdAt: row.created_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
        confirmedAt: row.confirmed_at ? row.confirmed_at.toISOString() : null,
        receiptId: row.receipt_id,
        refundedLate,
        payment:
          row.payment_id !== null
            ? {
                id: row.payment_id,
                status: row.payment_status!,
                amountCents: row.payment_amount_cents!,
                refundRef: row.payment_refund_ref,
                createdAt: row.payment_created_at!.toISOString(),
                updatedAt: row.payment_updated_at!.toISOString(),
              }
            : null,
        webhookEvents: row.payment_id ? (eventsByPayment.get(row.payment_id) ?? []) : [],
      };
    });

    const payload: AdminOrdersResponse = {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      serverTime: now.toISOString(),
    };
    return reply.code(200).send(payload);
  });
}
