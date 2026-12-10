import { Category, DropState, ErrorCode, OrderStatus, StockType } from '@dropvault/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createProofClients, liveDropWindow, makeRunTag } from './src/client.js';
import { loadProofEnv } from './src/env.js';
import { setProofMeta } from './src/report-meta.js';

const env = loadProofEnv();
const { api } = createProofClients(env);

describe('04-expiry', () => {
  afterAll(async () => {
    await api.test.resetClock();
    const health = await api.health();
    expect(health.clockOffsetMs).toBe(0);
  });

  it('expires unpaid reservation via controlled clock, frees stock for another player, and rejects late checkout', async (ctx) => {
    const kpiId = '4';
    const kpiName = 'Reservation expiry';
    const expected =
      'expired after TTL+1s (fake clock), re-reserved by B, late checkout 409 EXPIRED';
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
      const clockBefore = await api.test.clock();
      const window = liveDropWindow(clockBefore.nowMs);
      const drop = await admin.createDrop({
        gameId: game.id,
        title: `Proof 04 Expiry [${runTag}#${iter}]`,
        description: 'Controlled-clock reservation expiry proof drop',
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

      const heldRes = await playerA.reserve(drop.id, { quantity: 3 });
      expect(heldRes.status).toBeLessThan(500);
      expect(heldRes.ok).toBe(true);
      if (!heldRes.ok) {
        throw new Error(`Player A reserve failed with ${heldRes.status}`);
      }
      expect(heldRes.status).toBe(201);
      const held = heldRes.data;

      const ttlMs = Date.parse(held.expiresAt) - Date.parse(held.createdAt);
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
      setProofMeta(ctx, {
        id: kpiId,
        kpi: kpiName,
        expected,
        actual: `held by A, advancing clock by ${ttlMs + 1_000}ms`,
        stock: lastStock,
        detail: 'stock held by A before clock advance',
      });

      expect(heldStock.total).toBe(3);
      expect(heldStock.available).toBe(0);
      expect(heldStock.reserved).toBe(3);
      expect(heldStock.sold).toBe(0);
      expect(heldStock.dropState).toBe(DropState.SOLD_OUT);

      const adv = await api.test.advanceClock(ttlMs + 1_000);
      expect(adv.offsetMs).toBeGreaterThanOrEqual(clockBefore.offsetMs + ttlMs + 1_000);
      expect(adv.expiredCount).toBeGreaterThanOrEqual(1);

      const expiredOrder = await playerA.getOrder(held.orderId);
      expect(expiredOrder.order.status).toBe(OrderStatus.EXPIRED);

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
        actual: `expired A order, stock freed`,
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

      const lateCheckout = await playerA.checkout(held.orderId);
      expect(lateCheckout.status).toBeLessThan(500);
      expect(lateCheckout.ok).toBe(false);
      if (lateCheckout.ok) {
        throw new Error('Expected late checkout of expired order to fail');
      }
      expect(lateCheckout.status).toBe(409);
      expect(lateCheckout.error?.code).toBe(ErrorCode.EXPIRED);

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
        actual: `expired after TTL+1s, re-reserved by B (iter ${iter}/${env.PROOF_REPEAT})`,
        stock: lastStock,
        detail: 'expired after TTL+1s (fake clock), re-reserved by B',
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
    }

    setProofMeta(ctx, {
      id: kpiId,
      kpi: kpiName,
      expected,
      actual: 'expired after TTL+1s (fake clock), re-reserved by B, late checkout 409 EXPIRED',
      stock: lastStock,
      detail: `expired after TTL+1s (fake clock), re-reserved by B${repeatSuffix}`,
    });
  });
});
