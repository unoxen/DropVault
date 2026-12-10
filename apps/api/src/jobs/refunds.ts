import { randomUUID } from 'node:crypto';
import { PayStatus, ProviderRefundResponse } from '@dropvault/shared';
import type pg from 'pg';
import type { Clock } from '../clock.js';

export interface RefundProviderClient {
  refundPayment(params: {
    paymentId: string;
    amountCents: number;
    requestId: string;
    signal?: AbortSignal;
  }): Promise<{ refundRef: string }>;
}

export class HttpRefundProviderClient implements RefundProviderClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(options: { baseUrl: string; apiKey: string; timeoutMs?: number }) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 5000;
  }

  async refundPayment(params: {
    paymentId: string;
    amountCents: number;
    requestId: string;
    signal?: AbortSignal;
  }): Promise<{ refundRef: string }> {
    const res = await fetch(`${this.baseUrl}/refunds`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
        'idempotency-key': params.paymentId,
        'x-request-id': params.requestId,
      },
      body: JSON.stringify({
        paymentId: params.paymentId,
        amountCents: params.amountCents,
      }),
      signal: params.signal
        ? AbortSignal.any([params.signal, AbortSignal.timeout(this.timeoutMs)])
        : AbortSignal.timeout(this.timeoutMs),
    });

    if (!res.ok) {
      throw new Error(`Provider refund failed with HTTP ${res.status}`);
    }

    const parsed = ProviderRefundResponse.parse(await res.json());
    return { refundRef: parsed.refundRef };
  }
}

export interface RefundWorkerLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface RefundBatchResult {
  processed: number;
  refunded: number;
  failed: number;
}

export interface RefundWorkerOptions {
  pool: pg.Pool;
  clock: Clock;
  provider: RefundProviderClient;
  logger: RefundWorkerLogger;
  intervalMs?: number;
  batchSize?: number;
}

export class RefundWorker {
  private readonly pool: pg.Pool;
  private readonly clock: Clock;
  private readonly provider: RefundProviderClient;
  private readonly logger: RefundWorkerLogger;
  private readonly intervalMs: number;
  private readonly batchSize: number;

  private timer: NodeJS.Timeout | null = null;
  private enabled = false;
  private stopping = false;
  private stopController = new AbortController();
  private inFlight: Promise<RefundBatchResult> | null = null;

  constructor(options: RefundWorkerOptions) {
    this.pool = options.pool;
    this.clock = options.clock;
    this.provider = options.provider;
    this.logger = options.logger;
    this.intervalMs = options.intervalMs ?? 1000;
    this.batchSize = options.batchSize ?? 50;
  }

  async processPendingOnce(): Promise<RefundBatchResult> {
    // Step 1: short DB read released immediately before any outbound HTTP call.
    const pendingRes = await this.pool.query<{
      id: string;
      order_id: string;
      amount_cents: number;
    }>(
      `SELECT id, order_id, amount_cents
       FROM payments
       WHERE status = 'refund_pending'
       ORDER BY updated_at ASC
       LIMIT $1`,
      [this.batchSize],
    );

    const rows = pendingRes.rows;
    let processed = 0;
    let refunded = 0;
    let failed = 0;

    for (const row of rows) {
      if (this.stopping) {
        break;
      }

      let refundRef: string;
      try {
        // Step 2: outbound HTTP with zero DB connection held.
        const resp = await this.provider.refundPayment({
          paymentId: row.id,
          amountCents: row.amount_cents,
          requestId: randomUUID(),
          signal: this.stopController.signal,
        });
        refundRef = resp.refundRef;
      } catch (err) {
        if (this.stopping || this.stopController.signal.aborted) {
          break;
        }
        processed += 1;
        failed += 1;
        this.logger.warn(
          { err, paymentId: row.id, orderId: row.order_id },
          'Auto-refund provider call failed; leaving refund_pending for retry',
        );
        continue;
      }

      processed += 1;

      // Step 3: short conditional UPDATE after provider confirms refund.
      const now = this.clock.now();
      const updRes = await this.pool.query<{ id: string; order_id: string }>(
        `UPDATE payments
         SET status = 'refunded', refund_ref = $2, updated_at = $3
         WHERE id = $1 AND status = 'refund_pending'
         RETURNING id, order_id`,
        [row.id, refundRef, now],
      );
      if (updRes.rows.length === 1) {
        refunded += 1;
        this.logger.info(
          {
            event: 'payment.refunded',
            paymentId: row.id,
            orderId: row.order_id,
            from: PayStatus.REFUND_PENDING,
            to: PayStatus.REFUNDED,
            refundRef,
          },
          'Payment auto-refunded',
        );
      }
    }

    return {
      processed,
      refunded,
      failed,
    };
  }

  async tick(): Promise<RefundBatchResult | null> {
    if (this.inFlight !== null) {
      return null;
    }

    const run = this.processPendingOnce()
      .catch((err: unknown) => {
        this.logger.error({ err }, 'Auto-refund worker tick failed');
        return { processed: 0, refunded: 0, failed: 0 };
      })
      .finally(() => {
        if (this.inFlight === run) {
          this.inFlight = null;
        }
      });

    this.inFlight = run;
    return run;
  }

  triggerSoon(): void {
    if (!this.enabled) return;
    setImmediate(() => {
      if (this.enabled) {
        void this.tick();
      }
    });
  }

  start(): void {
    this.stopping = false;
    if (this.stopController.signal.aborted) {
      this.stopController = new AbortController();
    }
    this.enabled = true;
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.enabled = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.stopController.abort();
    if (this.inFlight) {
      await this.inFlight.catch(() => {});
    }
  }
}
