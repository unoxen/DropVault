import { randomUUID } from 'node:crypto';
import {
  Category,
  DropState,
  OrderStatus,
  PayStatus,
  StockType,
  WebhookEventResult,
  WebhookEventType,
} from '@dropvault/shared';
import { describe, expect, it } from 'vitest';
import { createProofClients, liveDropWindow, makeRunTag } from './src/client.js';
import { loadProofEnv } from './src/env.js';
import { setProofMeta } from './src/report-meta.js';

const env = loadProofEnv();
const { api, payments } = createProofClients(env);

describe('03-webhook-correctness', () => {
  it('applies succeeded webhook exactly once across parallel duplicates, ignores late failed, and rejects tampered signatures with 401', async (ctx) => {
    const kpiId = '3';
    const kpiName = 'Webhook correctness';
    const expected = '3× succeeded + late failed → 1 confirmed; tampered → 401';
    const repeatSuffix = env.PROOF_REPEAT > 1 ? ` (${env.PROOF_REPEAT}×)` : '';

    setProofMeta(ctx, {
      id: kpiId,
      kpi: kpiName,
      expected,
      actual: 'incomplete',
      stock: null,
      detail: 'starting',
    });

    const game = await api.getFirstGame();
    const admin = await api.loginAdmin();
    const runTag = makeRunTag();

    let lastStock = { total: 1, available: 0, reserved: 0, sold: 1 };

    for (let iter = 1; iter <= env.PROOF_REPEAT; iter++) {
      const clock = await api.test.clock();
      const window = liveDropWindow(clock.nowMs);
      const drop = await admin.createDrop({
        gameId: game.id,
        title: `Proof 03 Webhook [${runTag}#${iter}]`,
        description: 'Webhook idempotency and signature proof drop',
        category: Category.BATTLE_PASS,
        priceCents: 1499,
        stockType: StockType.POOLED,
        totalStock: 1,
        perPlayerLimit: 1,
        ...window,
      });

      const [player] = await api.test.createPlayers(1, 'webhook');
      if (!player) {
        throw new Error('Expected 1 created player');
      }

      const reserve = await player.reserve(drop.id, { quantity: 1 });
      expect(reserve.status).toBeLessThan(500);
      expect(reserve.ok).toBe(true);
      if (!reserve.ok) {
        throw new Error(`Reserve failed with ${reserve.status}`);
      }
      expect(reserve.status).toBe(201);

      const checkout = await player.checkout(reserve.data.orderId);
      expect(checkout.status).toBeLessThan(500);
      expect(checkout.ok).toBe(true);
      if (!checkout.ok) {
        throw new Error(`Checkout failed with ${checkout.status}`);
      }
      expect(checkout.status).toBe(201);

      const tamperedBeforeEventId = `evt_bad_pre_${randomUUID()}`;
      const succeededEventId = `evt_ok_${randomUUID()}`;
      const failedEventId = `evt_fail_${randomUUID()}`;
      const tamperedAfterEventId = `evt_bad_post_${randomUUID()}`;

      const sim = await payments.simulateSync({
        paymentId: checkout.data.paymentId,
        amountCents: checkout.data.amountCents,
        script: [
          {
            type: WebhookEventType.PAYMENT_SUCCEEDED,
            eventId: tamperedBeforeEventId,
            tamperSignature: true,
          },
          {
            type: WebhookEventType.PAYMENT_SUCCEEDED,
            eventId: succeededEventId,
            parallelGroup: 'dup-pair',
          },
          {
            type: WebhookEventType.PAYMENT_SUCCEEDED,
            eventId: succeededEventId,
            parallelGroup: 'dup-pair',
          },
          {
            type: WebhookEventType.PAYMENT_SUCCEEDED,
            eventId: succeededEventId,
          },
          {
            type: WebhookEventType.PAYMENT_FAILED,
            eventId: failedEventId,
          },
          {
            type: WebhookEventType.PAYMENT_SUCCEEDED,
            eventId: tamperedAfterEventId,
            tamperSignature: true,
          },
        ],
      });

      const stock = await admin.stock(drop.id);
      lastStock = {
        total: stock.total,
        available: stock.available,
        reserved: stock.reserved,
        sold: stock.sold,
      };
      setProofMeta(ctx, {
        id: kpiId,
        kpi: kpiName,
        expected,
        actual: `deliveries=${sim.deliveries.length} (iter ${iter}/${env.PROOF_REPEAT})`,
        stock: lastStock,
        detail: '3× succeeded + late failed → 1 confirmed; tampered → 401',
      });

      expect(sim.deliveries).toHaveLength(6);
      for (const delivery of sim.deliveries) {
        expect(delivery.httpStatus).not.toBeNull();
        expect(delivery.httpStatus!).toBeLessThan(500);
      }

      const [dTamperBefore, d0, d1, d2, d3, d4] = sim.deliveries;
      expect(dTamperBefore?.httpStatus).toBe(401);
      expect(dTamperBefore?.apiResult).toBe('UNAUTHORIZED');
      expect(dTamperBefore?.tampered).toBe(true);

      expect(d0?.httpStatus).toBe(200);
      expect(d1?.httpStatus).toBe(200);
      expect([d0?.apiResult, d1?.apiResult].sort()).toEqual([
        WebhookEventResult.APPLIED,
        WebhookEventResult.DUPLICATE,
      ]);

      expect(d2?.httpStatus).toBe(200);
      expect(d2?.apiResult).toBe(WebhookEventResult.DUPLICATE);

      expect(d3?.httpStatus).toBe(200);
      expect(d3?.apiResult).toBe(WebhookEventResult.IGNORED_STALE);

      expect(d4?.httpStatus).toBe(401);
      expect(d4?.apiResult).toBe('UNAUTHORIZED');
      expect(d4?.tampered).toBe(true);

      const orders = await admin.orders({ offerId: drop.id, pageSize: 10 });
      expect(orders.total).toBe(1);
      expect(orders.items).toHaveLength(1);

      const order = orders.items[0]!;
      expect(order.status).toBe(OrderStatus.CONFIRMED);
      expect(order.receiptId).toMatch(/^rcpt_/);
      expect(order.payment?.status).toBe(PayStatus.SUCCEEDED);
      expect(order.webhookEvents.map((e) => e.result)).toEqual([
        WebhookEventResult.APPLIED,
        WebhookEventResult.DUPLICATE,
        WebhookEventResult.DUPLICATE,
        WebhookEventResult.IGNORED_STALE,
      ]);
      expect(
        order.webhookEvents.some(
          (e) =>
            e.providerEventId === tamperedBeforeEventId ||
            e.providerEventId === tamperedAfterEventId,
        ),
      ).toBe(false);

      expect(stock.total).toBe(1);
      expect(stock.available).toBe(0);
      expect(stock.reserved).toBe(0);
      expect(stock.sold).toBe(1);
      expect(stock.dropState).toBe(DropState.SOLD_OUT);
      expect(stock.reconcile).toEqual({ ok: true, diffs: [] });

      const inv = await api.test.invariants(drop.id);
      expect(inv.ok).toBe(true);
      expect(inv.diffs).toEqual([]);
      expect(inv.recomputed.ordersConfirmed).toBe(1);
      expect(inv.recomputed.usagePurchased).toBe(1);
    }

    setProofMeta(ctx, {
      id: kpiId,
      kpi: kpiName,
      expected,
      actual: '3× succeeded + late failed → 1 confirmed; tampered → 401',
      stock: lastStock,
      detail: `3× succeeded + late failed → 1 confirmed; tampered → 401${repeatSuffix}`,
    });
  });
});
