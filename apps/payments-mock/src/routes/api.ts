import {
  ErrorCode,
  ProviderRefundRequest,
  SimulatePaymentRequest,
  type MockDeliveriesResponse,
  type ProviderRefundResponse,
  type SimulatePaymentAsyncResponse,
  type SimulatePaymentSyncResponse,
} from '@dropvault/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { PaymentsMockConfig } from '../config.js';
import type { WebhookDispatcher } from '../dispatcher.js';
import { AppError } from '../http/errors.js';
import { verifyApiKey } from '../signing.js';
import type { MockStore } from '../state.js';

const UuidSchema = z.string().uuid();
const IdempotencyKeySchema = z.string().trim().min(1).max(128);

export function registerApiRoutes(
  app: FastifyInstance,
  deps: {
    config: PaymentsMockConfig;
    store: MockStore;
    dispatcher: WebhookDispatcher;
  },
): void {
  const { config, store, dispatcher } = deps;

  const requireApiKey = async (req: FastifyRequest): Promise<void> => {
    const rawKey = req.headers['x-api-key'];
    const provided = typeof rawKey === 'string' ? rawKey : undefined;
    if (!verifyApiKey(provided, config.PROVIDER_API_KEY)) {
      throw new AppError(401, ErrorCode.UNAUTHORIZED, 'Invalid or missing API key');
    }
  };

  app.post('/refunds', { preHandler: requireApiKey }, async (req, reply) => {
    const rawIdemKey = req.headers['idempotency-key'];
    const idemParsed = IdempotencyKeySchema.safeParse(
      typeof rawIdemKey === 'string' ? rawIdemKey : undefined,
    );
    if (!idemParsed.success) {
      throw new AppError(
        400,
        ErrorCode.VALIDATION_FAILED,
        'Missing or invalid idempotency-key header',
      );
    }

    const body = ProviderRefundRequest.parse(req.body);
    const outcome = store.createOrGetRefund({
      idempotencyKey: idemParsed.data,
      paymentId: body.paymentId,
      amountCents: body.amountCents,
    });

    if (outcome.status === 'conflict') {
      throw new AppError(
        409,
        ErrorCode.CONFLICT,
        'Idempotency-Key already used for a different refund',
      );
    }

    if (outcome.status === 'created') {
      req.log.info(
        {
          event: 'provider.refund_created',
          paymentId: body.paymentId,
          amountCents: body.amountCents,
          refundRef: outcome.refundRef,
        },
        'Mock refund created',
      );
    }

    const payload: ProviderRefundResponse = {
      refundRef: outcome.refundRef,
      status: 'refunded',
    };
    return reply.code(outcome.status === 'created' ? 201 : 200).send(payload);
  });

  app.post('/simulate', { preHandler: requireApiKey }, async (req, reply) => {
    const body = SimulatePaymentRequest.parse(req.body);

    if (body.mode === 'sync') {
      const deliveries = await dispatcher.runScriptSync({
        paymentId: body.paymentId,
        amountCents: body.amountCents,
        script: body.script,
        requestId: req.id,
      });

      const payload: SimulatePaymentSyncResponse = {
        paymentId: body.paymentId,
        mode: 'sync',
        deliveries,
      };
      return reply.code(200).send(payload);
    }

    dispatcher.runScriptAsync({
      paymentId: body.paymentId,
      amountCents: body.amountCents,
      script: body.script,
      requestId: req.id,
    });

    const payload: SimulatePaymentAsyncResponse = {
      paymentId: body.paymentId,
      mode: 'async',
      scheduledCount: body.script.length,
    };
    return reply.code(202).send(payload);
  });

  app.get<{ Params: { paymentId: string } }>(
    '/deliveries/:paymentId',
    { preHandler: requireApiKey },
    async (req, reply) => {
      const paymentIdParsed = UuidSchema.safeParse(req.params.paymentId);
      if (!paymentIdParsed.success) {
        throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Invalid paymentId parameter');
      }

      const payload: MockDeliveriesResponse = {
        paymentId: paymentIdParsed.data,
        deliveries: store.getDeliveries(paymentIdParsed.data),
      };
      return reply.code(200).send(payload);
    },
  );
}
