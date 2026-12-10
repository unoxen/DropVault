import { StockType, type OfferInvariantsResponse } from '@dropvault/shared';
import type pg from 'pg';

export interface OfferStockSnapshot {
  invariants: OfferInvariantsResponse;
  opensAt: Date;
  endsAt: Date;
}

export async function computeOfferStockSnapshot(
  pool: pg.Pool,
  offerId: string,
): Promise<OfferStockSnapshot | null> {
  const client = await pool.connect();
  let destroyClient = false;

  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const offerRes = await client.query<{
      id: string;
      stock_type: StockType;
      total_stock: number;
      available_count: number;
      reserved_count: number;
      sold_count: number;
      per_player_limit: number;
      opens_at: Date;
      ends_at: Date;
    }>(
      `SELECT id, stock_type, total_stock, available_count, reserved_count, sold_count,
              per_player_limit, opens_at, ends_at
       FROM offers
       WHERE id = $1`,
      [offerId],
    );

    const offer = offerRes.rows[0];
    if (!offer) {
      await client.query('COMMIT');
      return null;
    }

    const ordersRes = await client.query<{
      orders_reserved: number;
      orders_confirmed: number;
    }>(
      `SELECT
         COALESCE(SUM(quantity) FILTER (WHERE status = 'reserved'), 0)::int AS orders_reserved,
         COALESCE(SUM(quantity) FILTER (WHERE status = 'confirmed'), 0)::int AS orders_confirmed
       FROM orders
       WHERE offer_id = $1`,
      [offerId],
    );
    const orders = ordersRes.rows[0]!;

    const usageRes = await client.query<{
      usage_held: number;
      usage_purchased: number;
      limit_violations: number;
    }>(
      `SELECT
         COALESCE(SUM(held), 0)::int AS usage_held,
         COALESCE(SUM(purchased), 0)::int AS usage_purchased,
         COUNT(*) FILTER (WHERE held + purchased > $2)::int AS limit_violations
       FROM player_offer_usage
       WHERE offer_id = $1`,
      [offerId, offer.per_player_limit],
    );
    const usage = usageRes.rows[0]!;

    let unitsTotal: number | null = null;
    let unitsAvailable: number | null = null;
    let unitsReserved: number | null = null;
    let unitsSold: number | null = null;
    let mismatchedUnitOrders: number | null = null;

    if (offer.stock_type === StockType.NUMBERED) {
      const unitsRes = await client.query<{
        units_total: number;
        units_available: number;
        units_reserved: number;
        units_sold: number;
        mismatched_unit_orders: number;
      }>(
        `SELECT
           COUNT(*)::int AS units_total,
           COUNT(*) FILTER (WHERE u.status = 'available')::int AS units_available,
           COUNT(*) FILTER (WHERE u.status = 'reserved')::int AS units_reserved,
           COUNT(*) FILTER (WHERE u.status = 'sold')::int AS units_sold,
           COUNT(*) FILTER (
             WHERE (u.status = 'reserved' AND (o.id IS NULL OR o.status <> 'reserved'))
                OR (u.status = 'sold' AND (o.id IS NULL OR o.status <> 'confirmed'))
           )::int AS mismatched_unit_orders
         FROM units u
         LEFT JOIN orders o ON o.id = u.order_id
         WHERE u.offer_id = $1`,
        [offerId],
      );
      const u = unitsRes.rows[0]!;
      unitsTotal = u.units_total;
      unitsAvailable = u.units_available;
      unitsReserved = u.units_reserved;
      unitsSold = u.units_sold;
      mismatchedUnitOrders = u.mismatched_unit_orders;
    }

    await client.query('COMMIT');

    const diffs: string[] = [];

    if (offer.available_count + offer.reserved_count + offer.sold_count !== offer.total_stock) {
      diffs.push(
        `counter_sum: available(${offer.available_count}) + reserved(${offer.reserved_count}) + sold(${offer.sold_count}) != total(${offer.total_stock})`,
      );
    }
    if (offer.reserved_count !== orders.orders_reserved) {
      diffs.push(
        `reserved vs orders: offer(${offer.reserved_count}) != orders(${orders.orders_reserved})`,
      );
    }
    if (offer.sold_count !== orders.orders_confirmed) {
      diffs.push(
        `sold vs orders: offer(${offer.sold_count}) != orders(${orders.orders_confirmed})`,
      );
    }
    if (offer.reserved_count !== usage.usage_held) {
      diffs.push(
        `reserved vs usage.held: offer(${offer.reserved_count}) != usage(${usage.usage_held})`,
      );
    }
    if (offer.sold_count !== usage.usage_purchased) {
      diffs.push(
        `sold vs usage.purchased: offer(${offer.sold_count}) != usage(${usage.usage_purchased})`,
      );
    }
    if (usage.limit_violations > 0) {
      diffs.push(`limit_violations: ${usage.limit_violations} player(s) exceed per_player_limit`);
    }

    if (offer.stock_type === StockType.NUMBERED) {
      if (unitsTotal !== offer.total_stock) {
        diffs.push(`units_total: units(${unitsTotal}) != offer.total(${offer.total_stock})`);
      }
      if (unitsAvailable !== offer.available_count) {
        diffs.push(
          `units_available: units(${unitsAvailable}) != offer.available(${offer.available_count})`,
        );
      }
      if (unitsReserved !== offer.reserved_count) {
        diffs.push(
          `units_reserved: units(${unitsReserved}) != offer.reserved(${offer.reserved_count})`,
        );
      }
      if (unitsSold !== offer.sold_count) {
        diffs.push(`units_sold: units(${unitsSold}) != offer.sold(${offer.sold_count})`);
      }
      if ((mismatchedUnitOrders ?? 0) > 0) {
        diffs.push(
          `mismatched_unit_orders: ${mismatchedUnitOrders} unit(s) out of sync with order status`,
        );
      }
    }

    return {
      invariants: {
        ok: diffs.length === 0,
        offerId: offer.id,
        stockType: offer.stock_type,
        counters: {
          total: offer.total_stock,
          available: offer.available_count,
          reserved: offer.reserved_count,
          sold: offer.sold_count,
        },
        recomputed: {
          ordersReserved: orders.orders_reserved,
          ordersConfirmed: orders.orders_confirmed,
          usageHeld: usage.usage_held,
          usagePurchased: usage.usage_purchased,
          limitViolations: usage.limit_violations,
          unitsTotal,
          unitsAvailable,
          unitsReserved,
          unitsSold,
          mismatchedUnitOrders,
        },
        diffs,
      },
      opensAt: offer.opens_at,
      endsAt: offer.ends_at,
    };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      destroyClient = true;
    }
    throw err;
  } finally {
    client.release(destroyClient);
  }
}

export async function computeOfferInvariants(
  pool: pg.Pool,
  offerId: string,
): Promise<OfferInvariantsResponse | null> {
  const snapshot = await computeOfferStockSnapshot(pool, offerId);
  return snapshot?.invariants ?? null;
}
