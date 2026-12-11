import { OrderStatus } from '@dropvault/shared';
import type pg from 'pg';
import type { Clock } from '../clock.js';
import { withTransaction } from '../db/pool.js';
import { releaseOrder } from '../services/inventory.js';

export interface SweeperLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface SweepResult {
  scannedCount: number;
  expiredCount: number;
}

export interface ReservationSweeperOptions {
  pool: pg.Pool;
  clock: Clock;
  logger: SweeperLogger;
  intervalMs?: number;
  batchSize?: number;
}

export class ReservationSweeper {
  private readonly pool: pg.Pool;
  private readonly clock: Clock;
  private readonly logger: SweeperLogger;
  private readonly intervalMs: number;
  private readonly batchSize: number;

  private timer: NodeJS.Timeout | null = null;
  private stopping = false;
  private inFlight: Promise<SweepResult> | null = null;

  constructor(options: ReservationSweeperOptions) {
    this.pool = options.pool;
    this.clock = options.clock;
    this.logger = options.logger;
    this.intervalMs = options.intervalMs ?? 1000;
    this.batchSize = options.batchSize ?? 200;
  }

  async runSweep(mode: 'scheduled' | 'forced'): Promise<SweepResult> {
    const now = this.clock.now();
    let scannedCount = 0;
    let expiredCount = 0;

    while (true) {
      const dueRes = await this.pool.query<{ id: string }>(
        `SELECT id
         FROM orders
         WHERE status = 'reserved' AND expires_at <= $1
         ORDER BY expires_at ASC
         LIMIT $2`,
        [now, this.batchSize],
      );

      const candidates = dueRes.rows;
      scannedCount += candidates.length;

      for (const { id } of candidates) {
        if (this.stopping) {
          break;
        }
        const result = await withTransaction(this.pool, async (client) => {
          const lockSql =
            mode === 'scheduled'
              ? `SELECT id FROM orders WHERE id = $1 AND status = 'reserved' AND expires_at <= $2 FOR UPDATE SKIP LOCKED`
              : `SELECT id FROM orders WHERE id = $1 AND status = 'reserved' AND expires_at <= $2 FOR UPDATE`;

          const locked = await client.query<{ id: string }>(lockSql, [id, now]);
          if (locked.rows.length === 0) {
            return { released: false } as const;
          }
          return releaseOrder(client, id, OrderStatus.EXPIRED, now);
        });

        if (result.released) {
          expiredCount += 1;
          this.logger.info(
            {
              event: 'order.expired',
              orderId: result.orderId,
              offerId: result.offerId,
              from: result.from,
              to: result.to,
            },
            'Expired reservation',
          );
        }
      }

      if (this.stopping || mode === 'scheduled' || candidates.length < this.batchSize) {
        break;
      }
    }

    return { scannedCount, expiredCount };
  }

  async tick(): Promise<SweepResult | null> {
    if (this.inFlight !== null) {
      return null;
    }

    const run = this.runSweep('scheduled')
      .catch((err: unknown) => {
        this.logger.error({ err }, 'Reservation sweeper tick failed');
        return { scannedCount: 0, expiredCount: 0 };
      })
      .finally(() => {
        if (this.inFlight === run) {
          this.inFlight = null;
        }
      });

    this.inFlight = run;
    return run;
  }

  async sweepNow(): Promise<SweepResult> {
    // Wait for any in-flight scheduled/forced sweep, then start a fresh forced run reading the latest Clock.
    while (this.inFlight) {
      await this.inFlight.catch(() => {});
    }

    const freshRun = this.runSweep('forced');
    this.inFlight = freshRun;
    try {
      return await freshRun;
    } finally {
      if (this.inFlight === freshRun) {
        this.inFlight = null;
      }
    }
  }

  start(): void {
    this.stopping = false;
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      await this.inFlight.catch(() => {});
    }
  }
}
