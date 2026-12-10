import {
  CatalogQuery,
  CatalogResponse,
  CatalogSort,
  Category,
  DropState,
  ErrorCode,
  GameDto,
  GamesResponse,
  OfferDetailResponse,
  OfferSummaryDto,
  OfferUnitDto,
  PlayerOfferUsageDto,
  StockType,
  type UnitGridState,
} from '@dropvault/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import type { Clock } from '../clock.js';
import { AppError } from '../http/errors.js';

export interface OfferRow {
  id: string;
  game_id: string;
  game_slug: string;
  game_name: string;
  title: string;
  description: string;
  category: Category;
  price_cents: number;
  stock_type: StockType;
  total_stock: number;
  available_count: number;
  reserved_count: number;
  sold_count: number;
  per_player_limit: number;
  opens_at: Date;
  ends_at: Date;
}

export function deriveDropState(
  offer: { opensAt: Date; endsAt: Date; availableCount: number },
  now: Date,
): DropState {
  if (now.getTime() < offer.opensAt.getTime()) return DropState.UPCOMING;
  if (now.getTime() >= offer.endsAt.getTime()) return DropState.ENDED;
  if (offer.availableCount === 0) return DropState.SOLD_OUT;
  return DropState.LIVE;
}

export function mapOfferRowToSummary(row: OfferRow, now: Date): OfferSummaryDto {
  return {
    id: row.id,
    gameId: row.game_id,
    gameSlug: row.game_slug,
    gameName: row.game_name,
    title: row.title,
    description: row.description,
    category: row.category,
    priceCents: row.price_cents,
    stockType: row.stock_type,
    totalStock: row.total_stock,
    availableCount: row.available_count,
    reservedCount: row.reserved_count,
    soldCount: row.sold_count,
    perPlayerLimit: row.per_player_limit,
    opensAt: row.opens_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    dropState: deriveDropState(
      {
        opensAt: row.opens_at,
        endsAt: row.ends_at,
        availableCount: row.available_count,
      },
      now,
    ),
  };
}

function resolveOrderBy(sort: CatalogSort): string {
  switch (sort) {
    case CatalogSort.OPENS_AT_ASC:
      return 'ORDER BY o.opens_at ASC, o.id ASC';
    case CatalogSort.OPENS_AT_DESC:
      return 'ORDER BY o.opens_at DESC, o.id ASC';
    case CatalogSort.PRICE_ASC:
      return 'ORDER BY o.price_cents ASC, o.opens_at ASC, o.id ASC';
    case CatalogSort.PRICE_DESC:
      return 'ORDER BY o.price_cents DESC, o.opens_at ASC, o.id ASC';
  }
}

const UuidParamSchema = z.string().uuid();

export function registerCatalogRoutes(
  app: FastifyInstance,
  deps: { pool: pg.Pool; clock: Clock },
): void {
  const { pool, clock } = deps;

  app.get('/api/games', async (_req, reply) => {
    const res = await pool.query<GameDto>('SELECT id, slug, name FROM games ORDER BY name ASC');
    reply.header('Cache-Control', 'public, max-age=300');
    const payload: GamesResponse = {
      games: res.rows,
      categories: Object.values(Category),
    };
    return reply.code(200).send(payload);
  });

  app.get('/api/offers', async (req, reply) => {
    const query = CatalogQuery.parse(req.query);
    const now = clock.now();

    const params: unknown[] = [];
    const addParam = (value: unknown): string => {
      params.push(value);
      return `$${params.length}`;
    };

    const conditions: string[] = [];

    if (query.q !== undefined) {
      const escaped = query.q.replace(/[\\%_]/g, '\\$&');
      const p = addParam(`%${escaped}%`);
      conditions.push(
        `(o.title ILIKE ${p} ESCAPE '\\' OR o.description ILIKE ${p} ESCAPE '\\' OR g.name ILIKE ${p} ESCAPE '\\')`,
      );
    }

    if (query.game && query.game.length > 0) {
      const p = addParam(query.game);
      conditions.push(`g.slug = ANY(${p}::text[])`);
    }

    if (query.category && query.category.length > 0) {
      const p = addParam(query.category);
      conditions.push(`o.category = ANY(${p}::category[])`);
    }

    if (query.minPriceCents !== undefined) {
      const p = addParam(query.minPriceCents);
      conditions.push(`o.price_cents >= ${p}`);
    }

    if (query.maxPriceCents !== undefined) {
      const p = addParam(query.maxPriceCents);
      conditions.push(`o.price_cents <= ${p}`);
    }

    if (query.opensFrom !== undefined) {
      const p = addParam(query.opensFrom);
      conditions.push(`o.opens_at >= ${p}::timestamptz`);
    }

    if (query.opensTo !== undefined) {
      const p = addParam(query.opensTo);
      conditions.push(`o.opens_at <= ${p}::timestamptz`);
    }

    if (query.state && query.state.length > 0) {
      const nowParam = addParam(now);
      const stateParam = addParam(query.state);
      conditions.push(
        `(CASE
          WHEN ${nowParam}::timestamptz < o.opens_at THEN 'upcoming'
          WHEN ${nowParam}::timestamptz >= o.ends_at THEN 'ended'
          WHEN o.available_count = 0 THEN 'sold_out'
          ELSE 'live'
        END) = ANY(${stateParam}::text[])`,
      );
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderSql = resolveOrderBy(query.sort);

    const countRes = await pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM offers o
       JOIN games g ON g.id = o.game_id
       ${whereSql}`,
      params,
    );
    const total = countRes.rows[0]?.total ?? 0;

    const offset = (query.page - 1) * query.pageSize;
    const limitParam = addParam(query.pageSize);
    const offsetParam = addParam(offset);

    const listRes = await pool.query<OfferRow>(
      `SELECT o.id, o.game_id, g.slug AS game_slug, g.name AS game_name,
              o.title, o.description, o.category, o.price_cents, o.stock_type,
              o.total_stock, o.available_count, o.reserved_count, o.sold_count,
              o.per_player_limit, o.opens_at, o.ends_at
       FROM offers o
       JOIN games g ON g.id = o.game_id
       ${whereSql}
       ${orderSql}
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params,
    );

    const payload: CatalogResponse = {
      items: listRes.rows.map((row) => mapOfferRowToSummary(row, now)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      serverTime: now.toISOString(),
    };
    return reply.code(200).send(payload);
  });

  app.get<{ Params: { id: string } }>('/api/offers/:id', async (req, reply) => {
    const offerId = UuidParamSchema.parse(req.params.id);
    const now = clock.now();

    const offerRes = await pool.query<OfferRow>(
      `SELECT o.id, o.game_id, g.slug AS game_slug, g.name AS game_name,
              o.title, o.description, o.category, o.price_cents, o.stock_type,
              o.total_stock, o.available_count, o.reserved_count, o.sold_count,
              o.per_player_limit, o.opens_at, o.ends_at
       FROM offers o
       JOIN games g ON g.id = o.game_id
       WHERE o.id = $1`,
      [offerId],
    );

    const row = offerRes.rows[0];
    if (!row) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Offer not found');
    }

    let units: OfferUnitDto[] = [];
    if (row.stock_type === StockType.NUMBERED) {
      const unitsRes = await pool.query<{ serial: number; state: UnitGridState }>(
        `SELECT
           u.serial,
           CASE
             WHEN u.status = 'available' THEN 'available'
             WHEN u.status = 'sold' THEN 'sold'
             WHEN o.buyer_id = $2 THEN 'reserved_by_me'
             ELSE 'reserved_by_others'
           END AS state
         FROM units u
         LEFT JOIN orders o ON o.id = u.order_id
         WHERE u.offer_id = $1
         ORDER BY u.serial ASC`,
        [offerId, req.user?.id ?? null],
      );
      units = unitsRes.rows;
    }

    let myUsage: PlayerOfferUsageDto | null = null;
    if (req.user) {
      const usageRes = await pool.query<{ held: number; purchased: number }>(
        `SELECT held, purchased
         FROM player_offer_usage
         WHERE offer_id = $1 AND player_id = $2`,
        [offerId, req.user.id],
      );
      const held = usageRes.rows[0]?.held ?? 0;
      const purchased = usageRes.rows[0]?.purchased ?? 0;
      myUsage = {
        held,
        purchased,
        remainingLimit: Math.max(0, row.per_player_limit - held - purchased),
      };
    }

    const payload: OfferDetailResponse = {
      offer: mapOfferRowToSummary(row, now),
      units,
      myUsage,
      serverTime: now.toISOString(),
    };
    return reply.code(200).send(payload);
  });
}
