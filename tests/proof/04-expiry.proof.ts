import {
  Category,
  DropState,
  ErrorCode,
  OrderStatus,
  PayStatus,
  StockType,
  WebhookEventResult,
  WebhookEventType,
  type AdminOrderDto,
} from '@dropvault/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createProofClients, liveDropWindow, makeRunTag } from './src/client.js';
import { loadProofEnv } from './src/env.js';
import { setProofMeta } from './src/report-meta.js';

const env = loadProofEnv();
const { api, payments } = createProofClients(env);

describe('04-expiry', () => {
  afterAll(async () => {
    await api.test.resetClock();
    const health = await api.health();
    expect(health.clockOffsetMs).toBe(0);
  });

  it('expires unpaid reservations via controlled clock, frees stock for another player, rejects late checkout, and auto-refunds late payment over live HTTP', async (ctx) => {
    const kpiId = '4';
    const kpiName = 'Reservation expiry';
    const expected =
      'expired after TTL+1s (fake clock), re-reserved by B, late checkout 409 EXPIRED, late payment auto-refunded';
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

    let lastStock = { total: 3, available: 2, reserved: 1, sold: 0 };

    for (let iter = 1; iter <= env.PROOF_REPEAT; iter++) {
      try {
        const clockBefore = await api.test.clock();
        const window = liveDropWindow(clockBefore.nowMs);
        const drop = await admin.createDrop({
          gameId: game.id,
          title: `Proof 04 Expiry [${runTag}#${iter}]`,
          description: 'Controlled-clock reservation expiry and live auto-refund proof drop',
          category: Category.CURRENCY_PACK,
          priceCents: 1999,
          stockType: StockType.POOLED,
          totalStock: 3,
          perPlayerLimit: 3,
          ...window,
        });

        const [playerA, playerB] = await api.test.createPlayers(2, 'expiry');
        if (!playerA || !playerB) {
          throw new Error('Expected 2 created players');
        }

        // Player A holds all 3 units across two orders: one without checkout, one with pending payment.
        const heldUnpaidRes = await playerA.reserve(drop.id, { quantity: 1 });
        expect(heldUnpaidRes.status).toBeLessThan(500);
        expect(heldUnpaidRes.ok).toBe(true);
        if (!heldUnpaidRes.ok) {
          throw new Error(`Player A unpaid reserve failed with ${heldUnpaidRes.status}`);
        }
        expect(heldUnpaidRes.status).toBe(201);
        const heldUnpaid = heldUnpaidRes.data;

        const heldCheckedOutRes = await playerA.reserve(drop.id, { quantity: 2 });
        expect(heldCheckedOutRes.status).toBeLessThan(500);
        expect(heldCheckedOutRes.ok).toBe(true);
        if (!heldCheckedOutRes.ok) {
          throw new Error(`Player A checked-out reserve failed with ${heldCheckedOutRes.status}`);
        }
        expect(heldCheckedOutRes.status).toBe(201);
        const heldCheckedOut = heldCheckedOutRes.data;

        const checkoutA = await playerA.checkout(heldCheckedOut.orderId);
        expect(checkoutA.status).toBeLessThan(500);
        expect(checkoutA.ok).toBe(true);
        if (!checkoutA.ok) {
          throw new Error(`Player A pre-expiry checkout failed with ${checkoutA.status}`);
        }
        expect(checkoutA.status).toBe(201);

        const ttlMs = Date.parse(heldCheckedOut.expiresAt) - Date.parse(heldCheckedOut.createdAt);
        expect(ttlMs).toBeGreaterThan(0);

        const blockedB = await playerB.reserve(drop.id, { quantity: 1 });
        expect(blockedB.status).toBeLessThan(500);
        expect(blockedB.ok).toBe(false);
        if (blockedB.ok) {
          throw new Error('Expected player B reserve to fail while stock is held');
        }
        expect(blockedB.status).toBe(409);
        expect(blockedB.error?.code).toBe(ErrorCode.SOLD_OUT);

        const heldStock = await admin.stock(drop.id);
        lastStock = {
          total: heldStock.total,
          available: heldStock.available,
          reserved: heldStock.reserved,
          sold: heldStock.sold,
        };
        const advanceMs = Math.max(
          ttlMs + 1_000,
          Date.parse(heldCheckedOut.expiresAt) - clockBefore.nowMs + 1_000,
        );
        setProofMeta(ctx, {
          id: kpiId,
          kpi: kpiName,
          expected,
          actual: `held by A, advancing clock by ${advanceMs}ms`,
          stock: lastStock,
          detail: 'stock held by A before clock advance',
        });

        expect(heldStock.total).toBe(3);
        expect(heldStock.available).toBe(0);
        expect(heldStock.reserved).toBe(3);
        expect(heldStock.sold).toBe(0);
        expect(heldStock.dropState).toBe(DropState.SOLD_OUT);

        const adv = await api.test.advanceClock(advanceMs);
        expect(adv.offsetMs).toBeGreaterThanOrEqual(clockBefore.offsetMs + advanceMs);
        expect(adv.expiredCount).toBeGreaterThanOrEqual(2);

        const expiredUnpaid = await playerA.getOrder(heldUnpaid.orderId);
        expect(expiredUnpaid.order.status).toBe(OrderStatus.EXPIRED);
        const expiredCheckedOut = await playerA.getOrder(heldCheckedOut.orderId);
        expect(expiredCheckedOut.order.status).toBe(OrderStatus.EXPIRED);

        const freedStock = await admin.stock(drop.id);
        lastStock = {
          total: freedStock.total,
          available: freedStock.available,
          reserved: freedStock.reserved,
          sold: freedStock.sold,
        };
        setProofMeta(ctx, {
          id: kpiId,
          kpi: kpiName,
          expected,
          actual: `expired A orders, stock freed`,
          stock: lastStock,
          detail: 'stock freed after TTL+1s advance',
        });

        expect(freedStock.total).toBe(3);
        expect(freedStock.available).toBe(3);
        expect(freedStock.reserved).toBe(0);
        expect(freedStock.sold).toBe(0);
        expect(freedStock.dropState).toBe(DropState.LIVE);
        expect(freedStock.reconcile).toEqual({ ok: true, diffs: [] });

        const reserveB = await playerB.reserve(drop.id, { quantity: 1 });
        expect(reserveB.status).toBeLessThan(500);
        expect(reserveB.ok).toBe(true);
        if (!reserveB.ok) {
          throw new Error(`Player B reserve after expiry failed with ${reserveB.status}`);
        }
        expect(reserveB.status).toBe(201);

        // Reject late checkout for both unpaid and previously checked-out expired orders.
        for (const expiredId of [heldUnpaid.orderId, heldCheckedOut.orderId]) {
          const lateCheckout = await playerA.checkout(expiredId);
          expect(lateCheckout.status).toBeLessThan(500);
          expect(lateCheckout.ok).toBe(false);
          if (lateCheckout.ok) {
            throw new Error(`Expected late checkout of expired order ${expiredId} to fail`);
          }
          expect(lateCheckout.status).toBe(409);
          expect(lateCheckout.error?.code).toBe(ErrorCode.EXPIRED);
        }

        // Late payment.succeeded after expiry -> late_refund + live RefundWorker -> payments-mock /refunds.
        const lateSim = await payments.simulateSync({
          paymentId: checkoutA.data.paymentId,
          amountCents: checkoutA.data.amountCents,
          script: [{ type: WebhookEventType.PAYMENT_SUCCEEDED }],
        });
        expect(lateSim.deliveries).toHaveLength(1);
        expect(lateSim.deliveries[0]?.httpStatus).toBe(200);
        expect(lateSim.deliveries[0]?.apiResult).toBe(WebhookEventResult.LATE_REFUND);

        const refundDeadline = Date.now() + 5_000;
        let refundedOrder: AdminOrderDto | undefined;
        while (Date.now() < refundDeadline) {
          const adminOrders = await admin.orders({
            offerId: drop.id,
            status: OrderStatus.EXPIRED,
            pageSize: 10,
          });
          refundedOrder = adminOrders.items.find((o) => o.id === heldCheckedOut.orderId);
          if (refundedOrder?.payment?.status === PayStatus.REFUNDED) {
            break;
          }
          await new Promise((r) => setTimeout(r, 25));
        }

        expect(refundedOrder).toBeDefined();
        expect(refundedOrder?.status).toBe(OrderStatus.EXPIRED);
        expect(refundedOrder?.refundedLate).toBe(true);
        expect(refundedOrder?.payment?.status).toBe(PayStatus.REFUNDED);
        expect(refundedOrder?.payment?.refundRef).toMatch(/^rfnd_/);
        expect(refundedOrder?.webhookEvents.map((e) => e.result)).toEqual([
          WebhookEventResult.LATE_REFUND,
        ]);

        const playerLateView = await playerA.getOrder(heldCheckedOut.orderId);
        expect(playerLateView.order.status).toBe(OrderStatus.EXPIRED);
        expect(playerLateView.order.paymentStatus).toBe(PayStatus.REFUNDED);
        expect(playerLateView.order.refundedLate).toBe(true);
        expect(playerLateView.order.receiptId).toBeNull();

        const finalStock = await admin.stock(drop.id);
        lastStock = {
          total: finalStock.total,
          available: finalStock.available,
          reserved: finalStock.reserved,
          sold: finalStock.sold,
        };
        setProofMeta(ctx, {
          id: kpiId,
          kpi: kpiName,
          expected,
          actual: `expired after TTL+1s, re-reserved by B, late pay refunded (iter ${iter}/${env.PROOF_REPEAT})`,
          stock: lastStock,
          detail: 'expired after TTL+1s (fake clock), re-reserved by B, late pay refunded',
        });

        expect(finalStock.total).toBe(3);
        expect(finalStock.available).toBe(2);
        expect(finalStock.reserved).toBe(1);
        expect(finalStock.sold).toBe(0);
        expect(finalStock.dropState).toBe(DropState.LIVE);
        expect(finalStock.reconcile).toEqual({ ok: true, diffs: [] });

        const inv = await api.test.invariants(drop.id);
        expect(inv.ok).toBe(true);
        expect(inv.diffs).toEqual([]);
        expect(inv.recomputed.ordersReserved).toBe(1);
        expect(inv.recomputed.usageHeld).toBe(1);
        expect(inv.recomputed.ordersConfirmed).toBe(0);

        const reset = await api.test.resetClock();
        expect(reset.offsetMs).toBe(0);
      } finally {
        await api.test.resetClock().catch(() => {});
      }
    }

    setProofMeta(ctx, {
      id: kpiId,
      kpi: kpiName,
      expected,
      actual:
        'expired after TTL+1s (fake clock), re-reserved by B, late checkout 409 EXPIRED, late pay refunded',
      stock: lastStock,
      detail: `expired after TTL+1s (fake clock), re-reserved by B, late pay refunded${repeatSuffix}`,
    });
  });
});
