import { CheckoutResponse, ReserveOfferRequest, ReserveOrderResponse } from '@dropvault/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import type { Clock } from '../clock.js';
import type { AppConfig } from '../config.js';
import { signCheckoutPayUrl } from '../payments/signing.js';
import { checkoutOrder, reserveOffer } from '../services/inventory.js';

const UuidSchema = z.string().uuid();

export function registerInventoryRoutes(
  app: FastifyInstance,
  deps: { pool: pg.Pool; clock: Clock; config: AppConfig },
): void {
  const { pool, clock, config } = deps;

  app.post<{ Params: { id: string } }>(
    '/api/offers/:id/reserve',
    { preHandler: requireAuth },
    async (req, reply) => {
      const offerId = UuidSchema.parse(req.params.id);
      const idempotencyKey = UuidSchema.parse(req.headers['idempotency-key']);
      const body = ReserveOfferRequest.parse(req.body);
      const now = clock.now();

      const { created, order } = await reserveOffer({
        pool,
        config,
        offerId,
        buyerId: req.user!.id,
        idempotencyKey,
        body,
        now,
      });

      if (created) {
        req.log.info(
          {
            event: 'order.reserved',
            orderId: order.id,
            offerId: order.offer_id,
            from: null,
            to: order.status,
            quantity: order.quantity,
            serials: order.serials,
          },
          'Order reserved',
        );
      }

      const payload: ReserveOrderResponse = {
        orderId: order.id,
        offerId: order.offer_id,
        buyerId: order.buyer_id,
        recipientId: order.recipient_id,
        isGift: order.buyer_id !== order.recipient_id,
        quantity: order.quantity,
        serials: order.serials,
        amountCents: order.amount_cents,
        status: order.status,
        createdAt: order.created_at.toISOString(),
        expiresAt: order.expires_at.toISOString(),
        serverTime: now.toISOString(),
      };

      return reply.code(created ? 201 : 200).send(payload);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/orders/:id/checkout',
    { preHandler: requireAuth },
    async (req, reply) => {
      const orderId = UuidSchema.parse(req.params.id);
      const now = clock.now();

      const { created, payment, expiresAt } = await checkoutOrder({
        pool,
        orderId,
        buyerId: req.user!.id,
        now,
      });

      const payUrl = signCheckoutPayUrl(config, {
        paymentId: payment.id,
        orderId,
        amountCents: payment.amount_cents,
        expiresAt,
        requestId: req.id,
      });

      if (created) {
        req.log.info(
          {
            event: 'payment.created',
            paymentId: payment.id,
            orderId,
            from: null,
            to: payment.status,
            amountCents: payment.amount_cents,
          },
          'Payment created',
        );
      }

      const payload: CheckoutResponse = {
        paymentId: payment.id,
        orderId,
        amountCents: payment.amount_cents,
        status: payment.status,
        payUrl,
        expiresAt: expiresAt.toISOString(),
        serverTime: now.toISOString(),
      };

      return reply.code(created ? 201 : 200).send(payload);
    },
  );
}
