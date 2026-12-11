import { createHash, randomBytes } from 'node:crypto';
import {
  ErrorCode,
  OrderStatus,
  PayStatus,
  PaymentWebhookPayload,
  WebhookAckResponse,
  WebhookEventResult,
} from '@dropvault/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Clock } from '../clock.js';
import type { AppConfig } from '../config.js';
import { withTransaction } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import type { RefundWorker } from '../jobs/refunds.js';
import { verifyWebhookSignature } from '../payments/signing.js';
import { nextPaymentState } from '../payments/state-machine.js';
import { releaseOrder } from '../services/inventory.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

interface TransitionLog {
  orderId: string;
  paymentId: string;
  offerId: string;
  paymentFrom: PayStatus;
  paymentTo: PayStatus;
  orderFrom?: OrderStatus;
  orderTo?: OrderStatus;
}

interface GiftLinkPostCommit {
  orderId: string;
  recipientUsername: string;
  rawGiftToken: string;
}

export function registerWebhookRoutes(
  app: FastifyInstance,
  deps: { pool: pg.Pool; clock: Clock; config: AppConfig; refundWorker?: RefundWorker },
): void {
  const { pool, clock, config, refundWorker } = deps;

  app.register(async (scoped) => {
    scoped.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
      try {
        const rawBody = Buffer.isBuffer(body) ? body : Buffer.from(body);
        req.rawBody = rawBody;
        if (rawBody.length === 0) {
          const err = Object.assign(
            new Error('Body cannot be empty when content-type is set to application/json'),
            { statusCode: 400 },
          );
          done(err, undefined);
          return;
        }
        done(null, JSON.parse(rawBody.toString('utf8')) as unknown);
      } catch (err) {
        const parseErr = Object.assign(new Error((err as Error).message), { statusCode: 400 });
        done(parseErr, undefined);
      }
    });

    scoped.post('/api/webhooks/payments', async (req, reply) => {
      const headerRaw = req.headers['x-signature'];
      const header = typeof headerRaw === 'string' ? headerRaw : undefined;
      const rawBody = req.rawBody ?? Buffer.alloc(0);

      const sigResult = verifyWebhookSignature({
        header,
        rawBody,
        secret: config.WEBHOOK_SECRET,
      });

      if (!sigResult.ok) {
        req.log.warn(
          { event: 'webhook.signature_invalid', reason: sigResult.reason },
          'Rejected webhook with invalid signature',
        );
        throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Invalid webhook signature');
      }

      const payload = PaymentWebhookPayload.parse(req.body);

      const txResult = await withTransaction(
        pool,
        async (
          client,
        ): Promise<{
          result: WebhookEventResult;
          transition: TransitionLog | null;
          giftLinkPostCommit: GiftLinkPostCommit | null;
          triggerRefund: boolean;
        }> => {
          // Global lock order: payment -> order -> usage -> units -> offer
          const payRes = await client.query<{
            id: string;
            order_id: string;
            amount_cents: number;
            status: PayStatus;
          }>(
            `SELECT id, order_id, amount_cents, status
             FROM payments
             WHERE id = $1
             FOR UPDATE`,
            [payload.paymentId],
          );

          // Sample Clock once per unit of work after acquiring the payment row lock so concurrent
          // duplicate webhooks record monotonic received_at/updated_at timestamps in lock order.
          const now = clock.now();

          const payment = payRes.rows[0];
          if (!payment) {
            await client.query(
              `INSERT INTO webhook_events (payment_id, provider_event_id, event_type, payload, received_at, result)
               VALUES (NULL, $1, $2, $3::jsonb, $4, $5)`,
              [
                payload.eventId,
                payload.type,
                JSON.stringify(payload),
                now,
                WebhookEventResult.UNKNOWN_PAYMENT,
              ],
            );
            return {
              result: WebhookEventResult.UNKNOWN_PAYMENT,
              transition: null,
              giftLinkPostCommit: null,
              triggerRefund: false,
            };
          }

          if (payload.amountCents !== payment.amount_cents) {
            throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Webhook amount mismatch');
          }

          const dupRes = await client.query(
            `SELECT 1
             FROM webhook_events
             WHERE payment_id = $1 AND provider_event_id = $2
             LIMIT 1`,
            [payment.id, payload.eventId],
          );
          const isExactDuplicate = dupRes.rows.length > 0;

          const orderRes = await client.query<{
            id: string;
            offer_id: string;
            buyer_id: string;
            recipient_id: string;
            quantity: number;
            serials: number[] | null;
            status: OrderStatus;
            expires_at: Date;
          }>(
            `SELECT id, offer_id, buyer_id, recipient_id, quantity, serials, status, expires_at
             FROM orders
             WHERE id = $1
             FOR UPDATE`,
            [payment.order_id],
          );
          const order = orderRes.rows[0];
          if (!order) {
            throw new Error(
              `Invariant failure: order ${payment.order_id} missing for payment ${payment.id}`,
            );
          }

          const orderConfirmable =
            order.status === OrderStatus.RESERVED && order.expires_at.getTime() > now.getTime();

          const decision = nextPaymentState({
            currentStatus: payment.status,
            eventType: payload.type,
            orderConfirmable,
            isExactDuplicate,
          });

          let giftLinkPostCommit: GiftLinkPostCommit | null = null;
          let orderFrom: OrderStatus | undefined;
          let orderTo: OrderStatus | undefined;

          if (decision.action === 'confirm_order') {
            const payUpd = await client.query(
              `UPDATE payments
               SET status = 'succeeded', updated_at = $2
               WHERE id = $1 AND status = 'pending'`,
              [payment.id, now],
            );
            if (payUpd.rowCount !== 1) {
              throw new Error(`Invariant failure updating payment ${payment.id} to succeeded`);
            }

            const receiptId = `rcpt_${randomBytes(16).toString('base64url')}`;
            const orderUpd = await client.query(
              `UPDATE orders
               SET status = 'confirmed', confirmed_at = $2, receipt_id = $3
               WHERE id = $1 AND status = 'reserved' AND expires_at > $2`,
              [order.id, now, receiptId],
            );
            if (orderUpd.rowCount !== 1) {
              throw new Error(`Invariant failure confirming order ${order.id}`);
            }
            orderFrom = OrderStatus.RESERVED;
            orderTo = OrderStatus.CONFIRMED;

            const usageUpd = await client.query(
              `UPDATE player_offer_usage
               SET held = held - $3, purchased = purchased + $3
               WHERE offer_id = $1 AND player_id = $2 AND held >= $3`,
              [order.offer_id, order.recipient_id, order.quantity],
            );
            if (usageUpd.rowCount !== 1) {
              throw new Error(`Invariant failure converting usage for order ${order.id}`);
            }

            if (order.serials !== null) {
              const unitsUpd = await client.query(
                `WITH target_units AS (
                   SELECT offer_id, serial
                   FROM units
                   WHERE order_id = $1 AND status = 'reserved'
                   ORDER BY serial ASC
                   FOR UPDATE
                 )
                 UPDATE units u
                 SET status = 'sold'
                 FROM target_units t
                 WHERE u.offer_id = t.offer_id AND u.serial = t.serial`,
                [order.id],
              );
              if (unitsUpd.rowCount !== order.quantity) {
                throw new Error(`Invariant failure marking units sold for order ${order.id}`);
              }
            }

            const offerUpd = await client.query(
              `UPDATE offers
               SET reserved_count = reserved_count - $2,
                   sold_count = sold_count + $2
               WHERE id = $1 AND reserved_count >= $2`,
              [order.offer_id, order.quantity],
            );
            if (offerUpd.rowCount !== 1) {
              throw new Error(`Invariant failure updating offer counters for order ${order.id}`);
            }

            if (order.buyer_id !== order.recipient_id) {
              const rawGiftToken = randomBytes(32).toString('base64url');
              const tokenHash = createHash('sha256').update(rawGiftToken, 'utf8').digest();
              const claimExpiresAt = new Date(
                now.getTime() + config.GIFT_CLAIM_TTL_HOURS * 3_600_000,
              );

              await client.query(
                `INSERT INTO gift_claims (token_hash, order_id, expires_at)
                 VALUES ($1, $2, $3)`,
                [tokenHash, order.id, claimExpiresAt],
              );

              const recipRes = await client.query<{ username: string }>(
                'SELECT username FROM users WHERE id = $1',
                [order.recipient_id],
              );
              const recipientUsername = recipRes.rows[0]?.username ?? order.recipient_id;

              giftLinkPostCommit = {
                orderId: order.id,
                recipientUsername,
                rawGiftToken,
              };
            }
          } else if (decision.action === 'fail_and_release_order') {
            const payUpd = await client.query(
              `UPDATE payments
               SET status = 'failed', updated_at = $2
               WHERE id = $1 AND status = 'pending'`,
              [payment.id, now],
            );
            if (payUpd.rowCount !== 1) {
              throw new Error(`Invariant failure updating payment ${payment.id} to failed`);
            }

            const rel = await releaseOrder(client, order.id, OrderStatus.PAYMENT_FAILED, now);
            if (rel.released) {
              orderFrom = rel.from;
              orderTo = rel.to;
            }
          } else if (decision.action === 'mark_refund_pending') {
            const payUpd = await client.query(
              `UPDATE payments
               SET status = 'refund_pending', updated_at = $2
               WHERE id = $1 AND status IN ('pending', 'failed')`,
              [payment.id, now],
            );
            if (payUpd.rowCount !== 1) {
              throw new Error(`Invariant failure updating payment ${payment.id} to refund_pending`);
            }

            if (
              order.status === OrderStatus.RESERVED &&
              order.expires_at.getTime() <= now.getTime()
            ) {
              const rel = await releaseOrder(client, order.id, OrderStatus.EXPIRED, now);
              if (rel.released) {
                orderFrom = rel.from;
                orderTo = rel.to;
              }
            }
          }

          await client.query(
            `INSERT INTO webhook_events (payment_id, provider_event_id, event_type, payload, received_at, result)
             VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
            [
              payment.id,
              payload.eventId,
              payload.type,
              JSON.stringify(payload),
              now,
              decision.webhookResult,
            ],
          );

          return {
            result: decision.webhookResult,
            transition: {
              orderId: order.id,
              paymentId: payment.id,
              offerId: order.offer_id,
              paymentFrom: payment.status,
              paymentTo: decision.nextStatus,
              ...(orderFrom && orderTo ? { orderFrom, orderTo } : {}),
            },
            giftLinkPostCommit,
            triggerRefund: decision.action === 'mark_refund_pending',
          };
        },
      );

      // Side effects strictly after commit.
      if (txResult.transition) {
        const t = txResult.transition;
        if (t.paymentFrom !== t.paymentTo) {
          req.log.info(
            {
              event: 'payment.transition',
              orderId: t.orderId,
              paymentId: t.paymentId,
              offerId: t.offerId,
              from: t.paymentFrom,
              to: t.paymentTo,
              webhookResult: txResult.result,
            },
            'Payment state transitioned via webhook',
          );
        }
        if (t.orderFrom && t.orderTo) {
          req.log.info(
            {
              event: 'order.transition',
              orderId: t.orderId,
              paymentId: t.paymentId,
              offerId: t.offerId,
              from: t.orderFrom,
              to: t.orderTo,
              webhookResult: txResult.result,
            },
            'Order state transitioned via webhook',
          );
        }
      }

      if (txResult.giftLinkPostCommit) {
        req.log.info(
          {
            event: 'gift.link_issued',
            orderId: txResult.giftLinkPostCommit.orderId,
            recipient: txResult.giftLinkPostCommit.recipientUsername,
            ...(config.APP_ENV !== 'production'
              ? {
                  claimUrl: `${config.PUBLIC_APP_URL.replace(/\/$/, '')}/gift/${txResult.giftLinkPostCommit.rawGiftToken}`,
                }
              : {}),
          },
          'Gift claim link issued',
        );
      }

      if (txResult.triggerRefund && refundWorker) {
        refundWorker.triggerSoon();
      }

      const ack: WebhookAckResponse = {
        received: true,
        result: txResult.result,
      };
      return reply.code(200).send(ack);
    });
  });
}
