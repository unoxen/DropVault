import {
  Category,
  DropState,
  ErrorCode,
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

describe('01-no-oversell-pooled', () => {
  it('enforces zero oversell across 500 concurrent reserve-and-pay attempts on 50 pooled units', async (ctx) => {
    const kpiId = '1';
    const kpiName = 'No oversell (pooled)';
    const expected = '50 confirmed, 450 SOLD_OUT, 0 oversell, 0 5xx';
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

    let lastStock = { total: 50, available: 0, reserved: 0, sold: 0 };

    for (let iter = 1; iter <= env.PROOF_REPEAT; iter++) {
      const clock = await api.test.clock();
      const window = liveDropWindow(clock.nowMs);
      const drop = await admin.createDrop({
        gameId: game.id,
        title: `Proof 01 Pooled [${runTag}#${iter}]`,
        description: 'Concurrent pooled oversell proof drop',
        category: Category.CURRENCY_PACK,
        priceCents: 1999,
        stockType: StockType.POOLED,
        totalStock: 50,
        perPlayerLimit: 1,
        ...window,
      });

      const players = await api.test.createPlayers(500, 'pooled');

      type PooledOutcome =
        | { kind: 'winner'; orderId: string; buyerId: string }
        | { kind: 'loser'; status: number; errorCode: string | null; rawText: string }
        | {
            kind: 'failed';
            stage: 'reserve' | 'checkout' | 'webhook' | 'exception';
            status: number;
            detail: string;
          };

      const outcomes = await Promise.all(
        players.map(async (player): Promise<PooledOutcome> => {
          try {
            const reserveRes = await player.reserve(drop.id, { quantity: 1 });
            if (reserveRes.status >= 500) {
              return {
                kind: 'failed',
                stage: 'reserve',
                status: reserveRes.status,
                detail: !reserveRes.ok ? reserveRes.rawText : 'Unexpected 5xx on reserve',
              };
            }

            if (!reserveRes.ok) {
              return {
                kind: 'loser',
                status: reserveRes.status,
                errorCode: reserveRes.error?.code ?? null,
                rawText: reserveRes.rawText,
              };
            }

            if (reserveRes.status !== 201) {
              return {
                kind: 'failed',
                stage: 'reserve',
                status: reserveRes.status,
                detail: `Expected HTTP 201 on reserve, got ${reserveRes.status}`,
              };
            }

            const checkoutRes = await player.checkout(reserveRes.data.orderId);
            if (checkoutRes.status >= 500 || !checkoutRes.ok || checkoutRes.status !== 201) {
              return {
                kind: 'failed',
                stage: 'checkout',
                status: checkoutRes.status,
                detail: !checkoutRes.ok
                  ? checkoutRes.rawText
                  : `Expected HTTP 201 on checkout, got ${checkoutRes.status}`,
              };
            }

            const sim = await payments.simulateSync({
              paymentId: checkoutRes.data.paymentId,
              amountCents: checkoutRes.data.amountCents,
              script: [{ type: WebhookEventType.PAYMENT_SUCCEEDED }],
            });
            if (
              sim.deliveries.length !== 1 ||
              sim.deliveries[0]?.httpStatus !== 200 ||
              sim.deliveries[0]?.apiResult !== WebhookEventResult.APPLIED
            ) {
              return {
                kind: 'failed',
                stage: 'webhook',
                status: sim.deliveries[0]?.httpStatus ?? 0,
                detail: JSON.stringify(sim.deliveries),
              };
            }

            return {
              kind: 'winner',
              orderId: reserveRes.data.orderId,
              buyerId: reserveRes.data.buyerId,
            };
          } catch (err) {
            return {
              kind: 'failed',
              stage: 'exception',
              status: 0,
              detail: err instanceof Error ? err.message : String(err),
            };
          }
        }),
      );

      const stock = await admin.stock(drop.id);
      lastStock = {
        total: stock.total,
        available: stock.available,
        reserved: stock.reserved,
        sold: stock.sold,
      };

      const winners = outcomes.filter((o) => o.kind === 'winner');
      const losers = outcomes.filter((o) => o.kind === 'loser');
      const failures = outcomes.filter((o) => o.kind === 'failed');

      setProofMeta(ctx, {
        id: kpiId,
        kpi: kpiName,
        expected,
        actual: `${winners.length} confirmed, ${losers.length} rejected, ${failures.length} failed (iter ${iter}/${env.PROOF_REPEAT})`,
        stock: lastStock,
        detail: `${outcomes.length} attempts → ${winners.length} confirmed, ${losers.length} rejected, ${failures.length} failed`,
      });

      expect(
        failures,
        `Unexpected failures in concurrent burst: ${JSON.stringify(failures.slice(0, 5))}`,
      ).toEqual([]);
      expect(outcomes).toHaveLength(500);
      expect(winners).toHaveLength(50);
      expect(losers).toHaveLength(450);

      for (const loser of losers) {
        expect(loser.status).toBe(409);
        expect(loser.errorCode).toBe(ErrorCode.SOLD_OUT);
      }

      expect(new Set(winners.map((w) => w.orderId)).size).toBe(50);
      expect(new Set(winners.map((w) => w.buyerId)).size).toBe(50);

      expect(stock.total).toBe(50);
      expect(stock.available).toBe(0);
      expect(stock.reserved).toBe(0);
      expect(stock.sold).toBe(50);
      expect(stock.dropState).toBe(DropState.SOLD_OUT);
      expect(stock.reconcile).toEqual({ ok: true, diffs: [] });

      const orders = await admin.orders({ offerId: drop.id, pageSize: 100 });
      expect(orders.total).toBe(50);
      expect(orders.items).toHaveLength(50);
      for (const order of orders.items) {
        expect(order.status).toBe(OrderStatus.CONFIRMED);
        expect(order.payment?.status).toBe(PayStatus.SUCCEEDED);
        expect(order.receiptId).toMatch(/^rcpt_/);
      }

      const inv = await api.test.invariants(drop.id);
      expect(inv.ok).toBe(true);
      expect(inv.diffs).toEqual([]);
      expect(inv.recomputed.ordersConfirmed).toBe(50);
      expect(inv.recomputed.ordersReserved).toBe(0);
      expect(inv.recomputed.usagePurchased).toBe(50);
      expect(inv.recomputed.usageHeld).toBe(0);
      expect(inv.recomputed.limitViolations).toBe(0);
    }

    setProofMeta(ctx, {
      id: kpiId,
      kpi: kpiName,
      expected,
      actual: '50 confirmed, 450 SOLD_OUT, 0 oversell, 0 5xx',
      stock: lastStock,
      detail: `500 attempts → 50 confirmed, 450 SOLD_OUT${repeatSuffix}`,
    });
  });
});
