import { randomUUID } from 'node:crypto';
import {
  ErrorCode,
  OrderStatus,
  PayStatus,
  StockType,
  type ReserveOfferRequest,
} from '@dropvault/shared';
import type pg from 'pg';
import type { AppConfig } from '../config.js';
import { withTransaction } from '../db/pool.js';
import { AppError } from '../http/errors.js';

const PG_INT4_MAX = 2_147_483_647;

export type ReleaseResult =
  | { released: false }
  | {
      released: true;
      orderId: string;
      offerId: string;
      from: typeof OrderStatus.RESERVED;
      to: typeof OrderStatus.EXPIRED | typeof OrderStatus.PAYMENT_FAILED;
    };

export async function releaseOrder(
  client: pg.PoolClient,
  orderId: string,
  targetStatus: typeof OrderStatus.EXPIRED | typeof OrderStatus.PAYMENT_FAILED,
  now: Date,
): Promise<ReleaseResult> {
  const orderRes = await client.query<{
    id: string;
    offer_id: string;
    recipient_id: string;
    quantity: number;
    serials: number[] | null;
  }>(
    `UPDATE orders
     SET status = $2::order_status
     WHERE id = $1
       AND status = 'reserved'
       AND ($2::order_status <> 'expired' OR expires_at <= $3)
     RETURNING id, offer_id, recipient_id, quantity, serials`,
    [orderId, targetStatus, now],
  );

  const row = orderRes.rows[0];
  if (!row) {
    return { released: false };
  }

  const usageRes = await client.query(
    `UPDATE player_offer_usage
     SET held = held - $3
     WHERE offer_id = $1 AND player_id = $2 AND held >= $3`,
    [row.offer_id, row.recipient_id, row.quantity],
  );
  if (usageRes.rowCount !== 1) {
    throw new Error(`Invariant failure releasing usage for order ${row.id}`);
  }

  if (row.serials !== null) {
    const unitsRes = await client.query(
      `WITH target_units AS (
         SELECT offer_id, serial
         FROM units
         WHERE order_id = $1 AND status = 'reserved'
         ORDER BY serial ASC
         FOR UPDATE
       )
       UPDATE units u
       SET status = 'available', order_id = NULL
       FROM target_units t
       WHERE u.offer_id = t.offer_id AND u.serial = t.serial`,
      [row.id],
    );
    if (unitsRes.rowCount !== row.quantity) {
      throw new Error(`Invariant failure releasing units for order ${row.id}`);
    }
  }

  const offerRes = await client.query(
    `UPDATE offers
     SET reserved_count = reserved_count - $2,
         available_count = available_count + $2
     WHERE id = $1 AND reserved_count >= $2`,
    [row.offer_id, row.quantity],
  );
  if (offerRes.rowCount !== 1) {
    throw new Error(`Invariant failure releasing offer stock for order ${row.id}`);
  }

  return {
    released: true,
    orderId: row.id,
    offerId: row.offer_id,
    from: OrderStatus.RESERVED,
    to: targetStatus,
  };
}

export interface ReservedOrderRecord {
  id: string;
  offer_id: string;
  buyer_id: string;
  recipient_id: string;
  quantity: number;
  serials: number[] | null;
  amount_cents: number;
  status: OrderStatus;
  created_at: Date;
  expires_at: Date;
}

export interface ReserveOfferResult {
  created: boolean;
  order: ReservedOrderRecord;
}

function sameSortedSerials(a: number[] | null, b: number[] | undefined): boolean {
  if (!b) return true;
  if (!a || a.length !== b.length) return false;
  const sortedA = [...a].sort((x, y) => x - y);
  const sortedB = [...b].sort((x, y) => x - y);
  return sortedA.every((val, idx) => val === sortedB[idx]);
}

export async function reserveOffer(params: {
  pool: pg.Pool;
  config: Pick<AppConfig, 'RESERVATION_TTL_SECONDS'>;
  offerId: string;
  buyerId: string;
  idempotencyKey: string;
  body: ReserveOfferRequest;
  now: Date;
}): Promise<ReserveOfferResult> {
  const { pool, config, offerId, buyerId, idempotencyKey, body, now } = params;

  const offerRes = await pool.query<{
    id: string;
    stock_type: StockType;
    price_cents: number;
    total_stock: number;
    per_player_limit: number;
    opens_at: Date;
    ends_at: Date;
  }>(
    `SELECT id, stock_type, price_cents, total_stock, per_player_limit, opens_at, ends_at
     FROM offers
     WHERE id = $1`,
    [offerId],
  );

  const offer = offerRes.rows[0];
  if (!offer) {
    throw new AppError(404, ErrorCode.NOT_FOUND, 'Offer not found');
  }

  if (offer.stock_type === StockType.POOLED && body.serials !== undefined) {
    throw new AppError(
      400,
      ErrorCode.VALIDATION_FAILED,
      'Serial selection is only supported for numbered offers',
    );
  }

  if (offer.stock_type === StockType.NUMBERED && body.serials !== undefined) {
    for (const serial of body.serials) {
      if (serial > offer.total_stock) {
        throw new AppError(
          400,
          ErrorCode.VALIDATION_FAILED,
          'Requested serial exceeds offer total stock',
        );
      }
    }
  }

  const quantity = body.serials ? body.serials.length : body.quantity!;
  const amountCents = offer.price_cents * quantity;
  if (!Number.isSafeInteger(amountCents) || amountCents > PG_INT4_MAX) {
    throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Order amount exceeds limit');
  }

  let recipientId = buyerId;
  if (body.recipientId !== undefined) {
    const uRes = await pool.query<{ id: string }>('SELECT id FROM users WHERE id = $1', [
      body.recipientId,
    ]);
    if (!uRes.rows[0]) {
      throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Recipient not found');
    }
    recipientId = uRes.rows[0].id;
  } else if (body.recipientUsername !== undefined) {
    const uRes = await pool.query<{ id: string }>('SELECT id FROM users WHERE username = $1', [
      body.recipientUsername,
    ]);
    if (!uRes.rows[0]) {
      throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Recipient not found');
    }
    recipientId = uRes.rows[0].id;
  }

  const newOrderId = randomUUID();
  const expiresAt = new Date(now.getTime() + config.RESERVATION_TTL_SECONDS * 1000);

  return withTransaction(pool, async (client): Promise<ReserveOfferResult> => {
    // Global lock order: order -> usage -> units -> offer
    const insertRes = await client.query<ReservedOrderRecord>(
      `INSERT INTO orders (
         id, offer_id, buyer_id, recipient_id, quantity, serials,
         amount_cents, status, expires_at, created_at, idempotency_key
       )
       VALUES ($1, $2, $3, $4, $5, NULL, $6, 'reserved', $7, $8, $9)
       ON CONFLICT (buyer_id, idempotency_key) DO NOTHING
       RETURNING id, offer_id, buyer_id, recipient_id, quantity, serials, amount_cents, status, created_at, expires_at`,
      [
        newOrderId,
        offerId,
        buyerId,
        recipientId,
        quantity,
        amountCents,
        expiresAt,
        now,
        idempotencyKey,
      ],
    );

    if (insertRes.rows.length === 0) {
      const existingRes = await client.query<ReservedOrderRecord>(
        `SELECT id, offer_id, buyer_id, recipient_id, quantity, serials, amount_cents, status, created_at, expires_at
         FROM orders
         WHERE buyer_id = $1 AND idempotency_key = $2`,
        [buyerId, idempotencyKey],
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(500, ErrorCode.INTERNAL, 'Failed to resolve idempotent order');
      }

      const paramsMatch =
        existing.offer_id === offerId &&
        existing.recipient_id === recipientId &&
        existing.quantity === quantity &&
        sameSortedSerials(existing.serials, body.serials);

      if (!paramsMatch) {
        throw new AppError(
          409,
          ErrorCode.CONFLICT,
          'Idempotency-Key already used with different reservation parameters',
        );
      }

      return { created: false, order: existing };
    }

    let order = insertRes.rows[0]!;

    if (now < offer.opens_at || now >= offer.ends_at) {
      throw new AppError(409, ErrorCode.NOT_LIVE, 'Drop is not currently live');
    }

    const usageRes = await client.query(
      `INSERT INTO player_offer_usage (offer_id, player_id, held, purchased)
       SELECT $1, $2, $3, 0
       FROM offers
       WHERE id = $1 AND $3 <= per_player_limit
       ON CONFLICT (offer_id, player_id) DO UPDATE
         SET held = player_offer_usage.held + EXCLUDED.held
         WHERE player_offer_usage.held + player_offer_usage.purchased + EXCLUDED.held
               <= (SELECT per_player_limit FROM offers WHERE id = $1)
       RETURNING held, purchased`,
      [offerId, recipientId, quantity],
    );
    if (usageRes.rows.length === 0) {
      throw new AppError(409, ErrorCode.LIMIT_EXCEEDED, 'Per-player purchase limit exceeded');
    }

    if (offer.stock_type === StockType.NUMBERED) {
      let allocatedSerials: number[];

      if (body.serials !== undefined) {
        const sorted = [...body.serials].sort((a, b) => a - b);
        const locked = await client.query<{ serial: number }>(
          `SELECT serial
           FROM units
           WHERE offer_id = $1 AND serial = ANY($2::int[]) AND status = 'available'
           ORDER BY serial ASC
           FOR UPDATE`,
          [offerId, sorted],
        );
        if (locked.rows.length !== sorted.length) {
          throw new AppError(
            409,
            ErrorCode.SERIAL_TAKEN,
            'One or more requested serials are no longer available',
          );
        }
        const updUnits = await client.query(
          `UPDATE units
           SET status = 'reserved', order_id = $3
           WHERE offer_id = $1 AND serial = ANY($2::int[]) AND status = 'available'`,
          [offerId, sorted, order.id],
        );
        if (updUnits.rowCount !== sorted.length) {
          throw new Error(`Invariant failure reserving specific serials for order ${order.id}`);
        }
        allocatedSerials = sorted;
      } else {
        const locked = await client.query<{ serial: number }>(
          `SELECT serial
           FROM units
           WHERE offer_id = $1 AND status = 'available'
           ORDER BY serial ASC
           LIMIT $2
           FOR UPDATE SKIP LOCKED`,
          [offerId, quantity],
        );
        if (locked.rows.length < quantity) {
          throw new AppError(409, ErrorCode.SOLD_OUT, 'Not enough available units');
        }
        allocatedSerials = locked.rows.map((r) => r.serial);
        const updUnits = await client.query(
          `UPDATE units
           SET status = 'reserved', order_id = $3
           WHERE offer_id = $1 AND serial = ANY($2::int[]) AND status = 'available'`,
          [offerId, allocatedSerials, order.id],
        );
        if (updUnits.rowCount !== quantity) {
          throw new Error(`Invariant failure reserving units for order ${order.id}`);
        }
      }

      const updOrder = await client.query<ReservedOrderRecord>(
        `UPDATE orders
         SET serials = $2
         WHERE id = $1
         RETURNING id, offer_id, buyer_id, recipient_id, quantity, serials, amount_cents, status, created_at, expires_at`,
        [order.id, allocatedSerials],
      );
      order = updOrder.rows[0]!;
    }

    const offerUpd = await client.query(
      `UPDATE offers
       SET available_count = available_count - $2,
           reserved_count = reserved_count + $2
       WHERE id = $1
         AND available_count >= $2
         AND opens_at <= $3
         AND $3 < ends_at
       RETURNING available_count, reserved_count, sold_count`,
      [offerId, quantity, now],
    );

    if (offerUpd.rows.length === 0) {
      if (now < offer.opens_at || now >= offer.ends_at) {
        throw new AppError(409, ErrorCode.NOT_LIVE, 'Drop is not currently live');
      }
      throw new AppError(409, ErrorCode.SOLD_OUT, 'Offer is sold out');
    }

    return { created: true, order };
  });
}

export interface CheckoutOrderResult {
  created: boolean;
  payment: {
    id: string;
    status: PayStatus;
    amount_cents: number;
  };
  expiresAt: Date;
}

export async function checkoutOrder(params: {
  pool: pg.Pool;
  orderId: string;
  buyerId: string;
  now: Date;
}): Promise<CheckoutOrderResult> {
  const { pool, orderId, buyerId, now } = params;

  return withTransaction(pool, async (client): Promise<CheckoutOrderResult> => {
    const preRes = await client.query<{ id: string; buyer_id: string }>(
      `SELECT id, buyer_id
       FROM orders
       WHERE id = $1`,
      [orderId],
    );
    const preOrder = preRes.rows[0];
    if (!preOrder || preOrder.buyer_id !== buyerId) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Order not found');
    }

    // Global lock order: payment -> order
    const payRes = await client.query<{ id: string; status: PayStatus; amount_cents: number }>(
      `SELECT id, status, amount_cents
       FROM payments
       WHERE order_id = $1
       FOR UPDATE`,
      [orderId],
    );
    const existingPay = payRes.rows[0];

    if (existingPay) {
      const orderRes = await client.query<{ status: OrderStatus; expires_at: Date }>(
        `SELECT status, expires_at
         FROM orders
         WHERE id = $1
         FOR UPDATE`,
        [orderId],
      );
      const order = orderRes.rows[0];
      if (!order) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Order not found');
      }
      if (
        order.status === OrderStatus.EXPIRED ||
        (order.status === OrderStatus.RESERVED && order.expires_at <= now)
      ) {
        throw new AppError(409, ErrorCode.EXPIRED, 'Reservation has expired');
      }
      if (order.status !== OrderStatus.RESERVED || existingPay.status !== PayStatus.PENDING) {
        throw new AppError(
          409,
          ErrorCode.CONFLICT,
          'Order cannot be checked out in its current state',
        );
      }
      return {
        created: false,
        payment: existingPay,
        expiresAt: order.expires_at,
      };
    }

    const orderRes = await client.query<{
      id: string;
      buyer_id: string;
      amount_cents: number;
      status: OrderStatus;
      expires_at: Date;
    }>(
      `SELECT id, buyer_id, amount_cents, status, expires_at
       FROM orders
       WHERE id = $1
       FOR UPDATE`,
      [orderId],
    );
    const order = orderRes.rows[0];
    if (!order || order.buyer_id !== buyerId) {
      throw new AppError(404, ErrorCode.NOT_FOUND, 'Order not found');
    }

    if (
      order.status === OrderStatus.EXPIRED ||
      (order.status === OrderStatus.RESERVED && order.expires_at <= now)
    ) {
      throw new AppError(409, ErrorCode.EXPIRED, 'Reservation has expired');
    }
    if (order.status !== OrderStatus.RESERVED) {
      throw new AppError(
        409,
        ErrorCode.CONFLICT,
        'Order cannot be checked out in its current state',
      );
    }

    const newPaymentId = randomUUID();
    const insertRes = await client.query<{ id: string; status: PayStatus; amount_cents: number }>(
      `INSERT INTO payments (id, order_id, amount_cents, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'pending', $4, $4)
       ON CONFLICT (order_id) DO NOTHING
       RETURNING id, status, amount_cents`,
      [newPaymentId, orderId, order.amount_cents, now],
    );

    if (insertRes.rows.length === 1) {
      return {
        created: true,
        payment: insertRes.rows[0]!,
        expiresAt: order.expires_at,
      };
    }

    const winnerRes = await client.query<{ id: string; status: PayStatus; amount_cents: number }>(
      `SELECT id, status, amount_cents
       FROM payments
       WHERE order_id = $1`,
      [orderId],
    );
    const winner = winnerRes.rows[0];
    if (!winner) {
      throw new AppError(500, ErrorCode.INTERNAL, 'Failed to resolve idempotent payment');
    }
    if (winner.status !== PayStatus.PENDING) {
      throw new AppError(
        409,
        ErrorCode.CONFLICT,
        'Order cannot be checked out in its current state',
      );
    }

    return {
      created: false,
      payment: winner,
      expiresAt: order.expires_at,
    };
  });
}
