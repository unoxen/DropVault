import { createHash } from 'node:crypto';
import {
  ClaimGiftRequest,
  ClaimGiftResponse,
  ErrorCode,
  GiftClaimStatus,
  MyOrderDto,
  MyOrdersResponse,
  OrderDetailResponse,
  OrderStatus,
  OrderViewerRole,
  PayStatus,
  ReceiptDto,
  StockType,
  UserRole,
} from '@dropvault/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import type { Clock } from '../clock.js';
import { AppError } from '../http/errors.js';

const UuidSchema = z.string().uuid();
const ReceiptIdParamSchema = z.string().min(1).max(128);

interface ViewerOrderRow {
  id: string;
  offer_id: string;
  offer_title: string;
  game_slug: string;
  game_name: string;
  stock_type: StockType;
  quantity: number;
  serials: number[] | null;
  amount_cents: number;
  status: OrderStatus;
  buyer_id: string;
  recipient_id: string;
  buyer_username: string;
  buyer_display_name: string;
  recipient_username: string;
  recipient_display_name: string;
  receipt_id: string | null;
  created_at: Date;
  expires_at: Date;
  confirmed_at: Date | null;
  payment_status: PayStatus | null;
  gift_claimed_at: Date | null;
  gift_claim_expires_at: Date | null;
}

interface ReceiptRow {
  receipt_id: string;
  order_id: string;
  offer_id: string;
  offer_title: string;
  game_name: string;
  stock_type: StockType;
  quantity: number;
  serials: number[] | null;
  amount_cents: number;
  confirmed_at: Date;
  buyer_id: string;
  buyer_username: string;
  buyer_display_name: string;
  recipient_id: string;
  recipient_username: string;
  recipient_display_name: string;
}

function mapOrderRowForViewer(row: ViewerOrderRow, viewerId: string, now: Date): MyOrderDto {
  const isGift = row.buyer_id !== row.recipient_id;
  const viewerRole = !isGift
    ? OrderViewerRole.SELF
    : row.buyer_id === viewerId
      ? OrderViewerRole.BUYER
      : OrderViewerRole.RECIPIENT;

  const counterparty =
    viewerRole === OrderViewerRole.SELF
      ? null
      : viewerRole === OrderViewerRole.BUYER
        ? { username: row.recipient_username, displayName: row.recipient_display_name }
        : { username: row.buyer_username, displayName: row.buyer_display_name };

  const refundedLate =
    row.status !== OrderStatus.CONFIRMED &&
    (row.payment_status === PayStatus.REFUND_PENDING || row.payment_status === PayStatus.REFUNDED);

  // Never expose a gift's receiptId to the buyer; only the confirmed recipient can access it.
  const receiptId =
    row.recipient_id === viewerId && row.status === OrderStatus.CONFIRMED ? row.receipt_id : null;

  let giftClaimStatus: GiftClaimStatus | null = null;
  if (isGift && row.status === OrderStatus.CONFIRMED && row.gift_claim_expires_at) {
    if (row.gift_claimed_at !== null) {
      giftClaimStatus = GiftClaimStatus.OPENED;
    } else if (row.gift_claim_expires_at.getTime() <= now.getTime()) {
      giftClaimStatus = GiftClaimStatus.LINK_EXPIRED;
    } else {
      giftClaimStatus = GiftClaimStatus.SENT;
    }
  }

  return {
    id: row.id,
    offerId: row.offer_id,
    offerTitle: row.offer_title,
    gameSlug: row.game_slug,
    gameName: row.game_name,
    stockType: row.stock_type,
    quantity: row.quantity,
    serials: row.serials,
    amountCents: row.amount_cents,
    status: row.status,
    paymentStatus: row.payment_status,
    refundedLate,
    isGift,
    viewerRole,
    counterparty,
    receiptId,
    giftClaimStatus,
    giftClaimedAt:
      isGift && row.status === OrderStatus.CONFIRMED && row.gift_claimed_at
        ? row.gift_claimed_at.toISOString()
        : null,
    giftClaimExpiresAt:
      isGift && row.status === OrderStatus.CONFIRMED && row.gift_claim_expires_at
        ? row.gift_claim_expires_at.toISOString()
        : null,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    confirmedAt: row.confirmed_at ? row.confirmed_at.toISOString() : null,
  };
}

function mapReceiptRowToDto(row: ReceiptRow): ReceiptDto {
  const isGift = row.buyer_id !== row.recipient_id;
  return {
    receiptId: row.receipt_id,
    qrPayload: row.receipt_id,
    orderId: row.order_id,
    offerId: row.offer_id,
    offerTitle: row.offer_title,
    gameName: row.game_name,
    stockType: row.stock_type,
    quantity: row.quantity,
    serials: row.serials,
    amountCents: row.amount_cents,
    confirmedAt: row.confirmed_at.toISOString(),
    recipient: {
      id: row.recipient_id,
      username: row.recipient_username,
      displayName: row.recipient_display_name,
    },
    isGift,
    giftedBy: isGift ? { username: row.buyer_username, displayName: row.buyer_display_name } : null,
  };
}

const VIEWER_ORDER_SELECT = `
  SELECT
    o.id, o.offer_id, off.title AS offer_title, g.slug AS game_slug, g.name AS game_name,
    off.stock_type, o.quantity, o.serials, o.amount_cents, o.status,
    o.buyer_id, o.recipient_id,
    buyer.username AS buyer_username, buyer.display_name AS buyer_display_name,
    recip.username AS recipient_username, recip.display_name AS recipient_display_name,
    o.receipt_id, o.created_at, o.expires_at, o.confirmed_at,
    p.status AS payment_status,
    gc.claimed_at AS gift_claimed_at, gc.expires_at AS gift_claim_expires_at
  FROM orders o
  JOIN offers off ON off.id = o.offer_id
  JOIN games g ON g.id = off.game_id
  JOIN users buyer ON buyer.id = o.buyer_id
  JOIN users recip ON recip.id = o.recipient_id
  LEFT JOIN payments p ON p.order_id = o.id
  LEFT JOIN gift_claims gc ON gc.order_id = o.id
`;

const RECEIPT_SELECT = `
  SELECT
    o.receipt_id, o.id AS order_id, o.offer_id, off.title AS offer_title, g.name AS game_name,
    off.stock_type, o.quantity, o.serials, o.amount_cents, o.confirmed_at,
    o.buyer_id, buyer.username AS buyer_username, buyer.display_name AS buyer_display_name,
    o.recipient_id, recip.username AS recipient_username, recip.display_name AS recipient_display_name
  FROM orders o
  JOIN offers off ON off.id = o.offer_id
  JOIN games g ON g.id = off.game_id
  JOIN users buyer ON buyer.id = o.buyer_id
  JOIN users recip ON recip.id = o.recipient_id
`;

export function registerOrderRoutes(
  app: FastifyInstance,
  deps: { pool: pg.Pool; clock: Clock },
): void {
  const { pool, clock } = deps;

  app.get('/api/orders', { preHandler: requireAuth }, async (req, reply) => {
    const now = clock.now();
    const viewerId = req.user!.id;

    const res = await pool.query<ViewerOrderRow>(
      `${VIEWER_ORDER_SELECT}
       WHERE o.buyer_id = $1
          OR (o.recipient_id = $1 AND o.status = 'confirmed')
       ORDER BY o.created_at DESC, o.id DESC`,
      [viewerId],
    );

    const payload: MyOrdersResponse = {
      items: res.rows.map((row) => mapOrderRowForViewer(row, viewerId, now)),
      serverTime: now.toISOString(),
    };
    return reply.code(200).send(payload);
  });

  app.get<{ Params: { id: string } }>(
    '/api/orders/:id',
    { preHandler: requireAuth },
    async (req, reply) => {
      const orderId = UuidSchema.parse(req.params.id);
      const now = clock.now();
      const viewerId = req.user!.id;

      const res = await pool.query<ViewerOrderRow>(
        `${VIEWER_ORDER_SELECT}
         WHERE o.id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (
        !row ||
        (row.buyer_id !== viewerId &&
          !(row.recipient_id === viewerId && row.status === OrderStatus.CONFIRMED))
      ) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Order not found');
      }

      const payload: OrderDetailResponse = {
        order: mapOrderRowForViewer(row, viewerId, now),
        serverTime: now.toISOString(),
      };
      return reply.code(200).send(payload);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/receipts/:id',
    { preHandler: requireAuth },
    async (req, reply) => {
      const receiptId = ReceiptIdParamSchema.parse(req.params.id);

      const res = await pool.query<ReceiptRow>(
        `${RECEIPT_SELECT}
         WHERE o.receipt_id = $1 AND o.status = 'confirmed'`,
        [receiptId],
      );
      const row = res.rows[0];
      if (!row || (req.user!.role !== UserRole.ADMIN && row.recipient_id !== req.user!.id)) {
        throw new AppError(404, ErrorCode.NOT_FOUND, 'Receipt not found');
      }

      return reply.code(200).send(mapReceiptRowToDto(row));
    },
  );

  app.post('/api/gifts/claim', { preHandler: requireAuth }, async (req, reply) => {
    const body = ClaimGiftRequest.parse(req.body);
    const now = clock.now();
    const tokenHash = createHash('sha256').update(body.token, 'utf8').digest();

    const claimRes = await pool.query<{
      order_id: string;
      receipt_id: string;
      claimed_at: Date;
    }>(
      `UPDATE gift_claims g
       SET claimed_at = $2
       FROM orders o
       WHERE g.token_hash = $1
         AND g.claimed_at IS NULL
         AND g.expires_at > $2
         AND o.id = g.order_id
         AND o.status = 'confirmed'
         AND o.recipient_id = $3
       RETURNING o.id AS order_id, o.receipt_id, g.claimed_at`,
      [tokenHash, now, req.user!.id],
    );

    const claimed = claimRes.rows[0];
    if (!claimed) {
      const lookupRes = await pool.query<{ claimed_at: Date | null; recipient_id: string }>(
        `SELECT g.claimed_at, o.recipient_id
         FROM gift_claims g
         JOIN orders o ON o.id = g.order_id
         WHERE g.token_hash = $1`,
        [tokenHash],
      );
      const existing = lookupRes.rows[0];
      if (existing && existing.recipient_id === req.user!.id && existing.claimed_at !== null) {
        throw new AppError(409, ErrorCode.ALREADY_CLAIMED, 'Gift has already been claimed');
      }
      throw new AppError(404, ErrorCode.GIFT_LINK_INVALID, 'Gift link is invalid or expired');
    }

    req.log.info(
      {
        event: 'gift.claimed',
        orderId: claimed.order_id,
        recipientId: req.user!.id,
      },
      'Gift claimed',
    );

    const receiptRes = await pool.query<ReceiptRow>(
      `${RECEIPT_SELECT}
       WHERE o.id = $1 AND o.status = 'confirmed'`,
      [claimed.order_id],
    );
    const receiptRow = receiptRes.rows[0];
    if (!receiptRow) {
      throw new AppError(500, ErrorCode.INTERNAL, 'Receipt missing for claimed gift');
    }

    const payload: ClaimGiftResponse = {
      orderId: claimed.order_id,
      receiptId: claimed.receipt_id,
      claimedAt: claimed.claimed_at.toISOString(),
      receipt: mapReceiptRowToDto(receiptRow),
    };
    return reply.code(200).send(payload);
  });
}
