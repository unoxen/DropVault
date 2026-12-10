import { randomUUID } from 'node:crypto';
import {
  Category,
  DropState,
  ErrorCode,
  OrderStatus,
  StockType,
  UnitGridState,
  WebhookEventResult,
  WebhookEventType,
} from '@dropvault/shared';
import { describe, expect, it } from 'vitest';
import { createProofClients, liveDropWindow, makeRunTag } from './src/client.js';
import { loadProofEnv } from './src/env.js';
import { setProofMeta } from './src/report-meta.js';

const env = loadProofEnv();
const { api, payments } = createProofClients(env);

describe('02-serial-and-limit', () => {
  it('allows exactly one winner among 50 concurrent attempts on numbered serial #7', async (ctx) => {
    const kpiId = '2a';
    const kpiName = 'Same serial';
    const expected = '1 winner on #7, 49 SERIAL_TAKEN, 0 5xx';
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

    let lastStock = { total: 10, available: 9, reserved: 0, sold: 1 };

    for (let iter = 1; iter <= env.PROOF_REPEAT; iter++) {
      const clock = await api.test.clock();
      const window = liveDropWindow(clock.nowMs);
      const drop = await admin.createDrop({
        gameId: game.id,
        title: `Proof 02a Serial [${runTag}#${iter}]`,
        description: 'Concurrent numbered serial proof drop',
        category: Category.SKIN,
        priceCents: 2499,
        stockType: StockType.NUMBERED,
        totalStock: 10,
        perPlayerLimit: 1,
        ...window,
      });

      const players = await api.test.createPlayers(50, 'serial');
      const attempts = await Promise.all(
        players.map(async (player) => {
          const res = await player.reserve(drop.id, { serials: [7] });
          expect(
            res.status,
            `Unexpected 5xx on serial reserve: ${!res.ok ? res.rawText : ''}`,
          ).toBeLessThan(500);
          return { player, res };
        }),
      );

      const winners = attempts.filter(
        (a): a is { player: (typeof players)[number]; res: Extract<typeof a.res, { ok: true }> } =>
          a.res.ok,
      );
      const losers = attempts.filter(
        (a): a is { player: (typeof players)[number]; res: Extract<typeof a.res, { ok: false }> } =>
          !a.res.ok,
      );

      if (winners.length !== 1) {
        const preStock = await admin.stock(drop.id);
        setProofMeta(ctx, {
          id: kpiId,
          kpi: kpiName,
          expected,
          actual: `${winners.length} winners, ${losers.length} losers`,
          stock: {
            total: preStock.total,
            available: preStock.available,
            reserved: preStock.reserved,
            sold: preStock.sold,
          },
          detail: `50 attempts on #7 → ${winners.length} winners`,
        });
      }

      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(49);

      const winner = winners[0]!;
      expect(winner.res.status).toBe(201);
      expect(winner.res.data.serials).toEqual([7]);

      for (const loser of losers) {
        expect(loser.res.status).toBe(409);
        expect(loser.res.error?.code).toBe(ErrorCode.SERIAL_TAKEN);
      }

      const checkout = await winner.player.checkout(winner.res.data.orderId);
      expect(checkout.status).toBeLessThan(500);
      expect(checkout.ok).toBe(true);
      if (!checkout.ok) {
        throw new Error(`Winner checkout failed with ${checkout.status}`);
      }
      expect(checkout.status).toBe(201);

      const sim = await payments.simulateSync({
        paymentId: checkout.data.paymentId,
        amountCents: checkout.data.amountCents,
        script: [{ type: WebhookEventType.PAYMENT_SUCCEEDED }],
      });
      expect(sim.deliveries).toHaveLength(1);
      expect(sim.deliveries[0]?.httpStatus).toBe(200);
      expect(sim.deliveries[0]?.apiResult).toBe(WebhookEventResult.APPLIED);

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
        actual: `1 winner on #7 (iter ${iter}/${env.PROOF_REPEAT})`,
        stock: lastStock,
        detail: '50 attempts on #7 → 1 winner',
      });

      expect(stock.total).toBe(10);
      expect(stock.available).toBe(9);
      expect(stock.reserved).toBe(0);
      expect(stock.sold).toBe(1);
      expect(stock.dropState).toBe(DropState.LIVE);
      expect(stock.reconcile).toEqual({ ok: true, diffs: [] });

      const offerDetail = await winner.player.getOffer(drop.id);
      const unit7 = offerDetail.units.find((u) => u.serial === 7);
      expect(unit7?.state).toBe(UnitGridState.SOLD);
      const otherUnits = offerDetail.units.filter((u) => u.serial !== 7);
      expect(otherUnits).toHaveLength(9);
      for (const unit of otherUnits) {
        expect(unit.state).toBe(UnitGridState.AVAILABLE);
      }

      const orders = await admin.orders({ offerId: drop.id, pageSize: 20 });
      expect(orders.total).toBe(1);
      expect(orders.items[0]?.status).toBe(OrderStatus.CONFIRMED);
      expect(orders.items[0]?.serials).toEqual([7]);

      const inv = await api.test.invariants(drop.id);
      expect(inv.ok).toBe(true);
      expect(inv.diffs).toEqual([]);
      expect(inv.recomputed.unitsTotal).toBe(10);
      expect(inv.recomputed.unitsSold).toBe(1);
      expect(inv.recomputed.unitsAvailable).toBe(9);
      expect(inv.recomputed.unitsReserved).toBe(0);
      expect(inv.recomputed.mismatchedUnitOrders).toBe(0);
    }

    setProofMeta(ctx, {
      id: kpiId,
      kpi: kpiName,
      expected,
      actual: '1 winner on #7, 49 SERIAL_TAKEN, 0 5xx',
      stock: lastStock,
      detail: `50 attempts on #7 → 1 winner${repeatSuffix}`,
    });
  });

  it('enforces per-player limit 2 across concurrent first-time requests and idempotency-key race', async (ctx) => {
    const kpiId = '2b';
    const kpiName = 'Per-player limit';
    const expected = '20+20 parallel limit 2 → 2 sold; same-key → 1 held, 0 5xx';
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

    let lastStock = { total: 100, available: 97, reserved: 1, sold: 2 };

    for (let iter = 1; iter <= env.PROOF_REPEAT; iter++) {
      const clock = await api.test.clock();
      const window = liveDropWindow(clock.nowMs);
      const drop = await admin.createDrop({
        gameId: game.id,
        title: `Proof 02b Limit [${runTag}#${iter}]`,
        description: 'Concurrent per-player limit and idempotency proof drop',
        category: Category.BUNDLE,
        priceCents: 999,
        stockType: StockType.POOLED,
        totalStock: 100,
        perPlayerLimit: 2,
        ...window,
      });

      const [player1, player2] = await api.test.createPlayers(2, 'limit');
      if (!player1 || !player2) {
        throw new Error('Expected 2 created players');
      }

      // Round 1: player1 has no usage row yet and sends 20 parallel reserves with distinct keys.
      const round1 = await Promise.all(
        Array.from({ length: 20 }, async () => {
          const res = await player1.reserve(drop.id, { quantity: 1 });
          expect(
            res.status,
            `Unexpected 5xx on round 1 reserve: ${!res.ok ? res.rawText : ''}`,
          ).toBeLessThan(500);
          return res;
        }),
      );

      const round1Wins = round1.filter((r): r is Extract<typeof r, { ok: true }> => r.ok);
      const round1Losses = round1.filter((r): r is Extract<typeof r, { ok: false }> => !r.ok);

      if (round1Wins.length !== 2) {
        const s = await admin.stock(drop.id);
        setProofMeta(ctx, {
          id: kpiId,
          kpi: kpiName,
          expected,
          actual: `round1 wins=${round1Wins.length}`,
          stock: { total: s.total, available: s.available, reserved: s.reserved, sold: s.sold },
          detail: 'round1 limit check failed',
        });
      }

      expect(round1Wins).toHaveLength(2);
      expect(round1Losses).toHaveLength(18);
      for (const win of round1Wins) {
        expect(win.status).toBe(201);
      }
      for (const loss of round1Losses) {
        expect(loss.status).toBe(409);
        expect(loss.error?.code).toBe(ErrorCode.LIMIT_EXCEEDED);
      }

      // Confirm both winning orders in parallel.
      await Promise.all(
        round1Wins.map(async (win) => {
          const checkout = await player1.checkout(win.data.orderId);
          expect(checkout.status).toBeLessThan(500);
          expect(checkout.ok).toBe(true);
          if (!checkout.ok) {
            throw new Error(`Checkout failed with ${checkout.status}`);
          }
          expect(checkout.status).toBe(201);

          const sim = await payments.simulateSync({
            paymentId: checkout.data.paymentId,
            amountCents: checkout.data.amountCents,
            script: [{ type: WebhookEventType.PAYMENT_SUCCEEDED }],
          });
          expect(sim.deliveries).toHaveLength(1);
          expect(sim.deliveries[0]?.httpStatus).toBe(200);
          expect(sim.deliveries[0]?.apiResult).toBe(WebhookEventResult.APPLIED);
        }),
      );

      // Round 2: player1 already at limit 2 sends 20 more parallel reserves.
      const round2 = await Promise.all(
        Array.from({ length: 20 }, async () => {
          const res = await player1.reserve(drop.id, { quantity: 1 });
          expect(
            res.status,
            `Unexpected 5xx on round 2 reserve: ${!res.ok ? res.rawText : ''}`,
          ).toBeLessThan(500);
          return res;
        }),
      );

      const round2Wins = round2.filter((r) => r.ok);
      const round2Losses = round2.filter((r): r is Extract<typeof r, { ok: false }> => !r.ok);
      expect(round2Wins).toHaveLength(0);
      expect(round2Losses).toHaveLength(20);
      for (const loss of round2Losses) {
        expect(loss.status).toBe(409);
        expect(loss.error?.code).toBe(ErrorCode.LIMIT_EXCEEDED);
      }

      const p1Detail = await player1.getOffer(drop.id);
      expect(p1Detail.myUsage).toEqual({ held: 0, purchased: 2, remainingLimit: 0 });

      // Same-Idempotency-Key race for player2: two concurrent requests share one UUID.
      const sharedKey = randomUUID();
      const sameKeyResults = await Promise.all([
        player2.reserve(drop.id, { quantity: 1 }, { idempotencyKey: sharedKey }),
        player2.reserve(drop.id, { quantity: 1 }, { idempotencyKey: sharedKey }),
      ]);

      for (const res of sameKeyResults) {
        expect(res.status).toBeLessThan(500);
        expect(res.ok).toBe(true);
      }
      const [sk0, sk1] = sameKeyResults;
      if (!sk0?.ok || !sk1?.ok) {
        throw new Error('Expected both same-Idempotency-Key requests to succeed');
      }
      expect([sk0.status, sk1.status].sort((a, b) => a - b)).toEqual([200, 201]);
      expect(sk0.data.orderId).toBe(sk1.data.orderId);

      const p2Detail = await player2.getOffer(drop.id);
      expect(p2Detail.myUsage).toEqual({ held: 1, purchased: 0, remainingLimit: 1 });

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
        actual: `2 sold, 1 held (iter ${iter}/${env.PROOF_REPEAT})`,
        stock: lastStock,
        detail: '20+20 parallel, limit 2 → 2 sold; same-key → 1 held',
      });

      expect(stock.total).toBe(100);
      expect(stock.available).toBe(97);
      expect(stock.reserved).toBe(1);
      expect(stock.sold).toBe(2);
      expect(stock.dropState).toBe(DropState.LIVE);
      expect(stock.reconcile).toEqual({ ok: true, diffs: [] });

      const inv = await api.test.invariants(drop.id);
      expect(inv.ok).toBe(true);
      expect(inv.diffs).toEqual([]);
      expect(inv.recomputed.ordersConfirmed).toBe(2);
      expect(inv.recomputed.ordersReserved).toBe(1);
      expect(inv.recomputed.usagePurchased).toBe(2);
      expect(inv.recomputed.usageHeld).toBe(1);
      expect(inv.recomputed.limitViolations).toBe(0);
    }

    setProofMeta(ctx, {
      id: kpiId,
      kpi: kpiName,
      expected,
      actual: '20+20 parallel limit 2 → 2 sold; same-key → 1 held, 0 5xx',
      stock: lastStock,
      detail: `20+20 parallel, limit 2 → 2 sold; same-key → 1 held${repeatSuffix}`,
    });
  });
});
