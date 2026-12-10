import { randomUUID } from 'node:crypto';
import type {
  MockDeliveryRecordDto,
  PaymentWebhookPayload,
  SimulateWebhookStep,
} from '@dropvault/shared';
import type { PaymentsMockConfig } from './config.js';
import { signWebhookHeader } from './signing.js';
import type { MockStore } from './state.js';

export interface DispatcherLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface WebhookDispatcherOptions {
  config: PaymentsMockConfig;
  store: MockStore;
  logger: DispatcherLogger;
  fetchFn?: typeof fetch;
  nowMs?: () => number;
}

interface PendingTimer {
  timer: NodeJS.Timeout;
  cancel: () => void;
}

export class WebhookDispatcher {
  private readonly config: PaymentsMockConfig;
  private readonly store: MockStore;
  private readonly logger: DispatcherLogger;
  private readonly fetchFn: typeof fetch;
  private readonly nowMs: () => number;
  private readonly activeTimers = new Set<PendingTimer>();
  private readonly inFlightAsync = new Set<Promise<void>>();
  private readonly closeController = new AbortController();
  private closed = false;

  constructor(options: WebhookDispatcherOptions) {
    this.config = options.config;
    this.store = options.store;
    this.logger = options.logger;
    this.fetchFn = options.fetchFn ?? fetch;
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  groupSteps(script: SimulateWebhookStep[]): SimulateWebhookStep[][] {
    const batches: SimulateWebhookStep[][] = [];
    for (const step of script) {
      const prevBatch = batches[batches.length - 1];
      const prevStep = prevBatch?.[0];
      if (
        prevBatch &&
        prevStep &&
        step.parallelGroup !== undefined &&
        prevStep.parallelGroup === step.parallelGroup
      ) {
        prevBatch.push(step);
      } else {
        batches.push([step]);
      }
    }
    return batches;
  }

  private sleep(ms: number): Promise<boolean> {
    if (this.closed) {
      return Promise.resolve(false);
    }
    if (ms <= 0) {
      return Promise.resolve(true);
    }

    return new Promise<boolean>((resolve) => {
      const entry: PendingTimer = {
        timer: setTimeout(() => {
          this.activeTimers.delete(entry);
          resolve(!this.closed);
        }, ms),
        cancel: () => {
          this.activeTimers.delete(entry);
          resolve(false);
        },
      };
      this.activeTimers.add(entry);
    });
  }

  private async deliverStep(params: {
    paymentId: string;
    amountCents: number;
    step: SimulateWebhookStep;
    requestId: string;
  }): Promise<MockDeliveryRecordDto | null> {
    const { paymentId, amountCents, step, requestId } = params;

    if (step.delayMs > 0) {
      const shouldContinue = await this.sleep(step.delayMs);
      if (!shouldContinue || this.closed) {
        return null;
      }
    } else if (this.closed) {
      return null;
    }

    const eventId = step.eventId ?? `evt_${randomUUID()}`;
    const payload: PaymentWebhookPayload = {
      eventId,
      type: step.type,
      paymentId,
      amountCents,
    };
    const rawBody = JSON.stringify(payload);
    const sentAtMs = this.nowMs();
    const timestampSec = Math.floor(sentAtMs / 1000);
    const sigHeader = signWebhookHeader(this.config.WEBHOOK_SECRET, rawBody, timestampSec, {
      tamper: step.tamperSignature,
    });

    const targetUrl = `${this.config.API_INTERNAL_URL.replace(/\/$/, '')}/api/webhooks/payments`;
    const startPerf = performance.now();
    let httpStatus: number | null = null;
    let apiResult: string | null = null;
    let error: string | null = null;

    try {
      const res = await this.fetchFn(targetUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-signature': sigHeader,
          'x-request-id': requestId,
        },
        body: rawBody,
        signal: AbortSignal.any([this.closeController.signal, AbortSignal.timeout(10_000)]),
      });
      httpStatus = res.status;

      const text = await res.text();
      if (text.length > 0) {
        try {
          const parsed: unknown = JSON.parse(text);
          if (parsed !== null && typeof parsed === 'object') {
            const obj = parsed as Record<string, unknown>;
            if (res.ok && typeof obj.result === 'string') {
              apiResult = obj.result;
            } else if (!res.ok && typeof obj.code === 'string') {
              apiResult = obj.code;
            }
          }
        } catch {
          apiResult = null;
        }
      }
    } catch (err) {
      if (this.closed) {
        return null;
      }
      error = err instanceof Error ? err.message : String(err);
    }

    const durationMs = Math.max(0, Math.round(performance.now() - startPerf));
    const record: MockDeliveryRecordDto = {
      id: randomUUID(),
      paymentId,
      eventId,
      type: step.type,
      tampered: step.tamperSignature,
      requestId,
      sentAt: new Date(sentAtMs).toISOString(),
      durationMs,
      httpStatus,
      apiResult,
      error,
    };

    this.store.addDelivery(record);
    this.logger.info(
      {
        event: 'provider.webhook_delivered',
        paymentId,
        eventId,
        type: step.type,
        tampered: step.tamperSignature,
        httpStatus,
        apiResult,
        error,
        durationMs,
        requestId,
      },
      'Webhook delivery completed',
    );

    return record;
  }

  async runScriptSync(params: {
    paymentId: string;
    amountCents: number;
    script: SimulateWebhookStep[];
    requestId: string;
  }): Promise<MockDeliveryRecordDto[]> {
    const batches = this.groupSteps(params.script);
    const records: MockDeliveryRecordDto[] = [];

    for (const batch of batches) {
      if (this.closed) {
        break;
      }
      const batchResults = await Promise.all(
        batch.map((step) =>
          this.deliverStep({
            paymentId: params.paymentId,
            amountCents: params.amountCents,
            step,
            requestId: params.requestId,
          }),
        ),
      );
      for (const rec of batchResults) {
        if (rec) {
          records.push(rec);
        }
      }
    }

    return records;
  }

  runScriptAsync(params: {
    paymentId: string;
    amountCents: number;
    script: SimulateWebhookStep[];
    requestId: string;
  }): void {
    if (this.closed) {
      return;
    }

    const task = this.runScriptSync(params)
      .then(() => undefined)
      .catch((err: unknown) => {
        this.logger.error(
          { err, paymentId: params.paymentId, requestId: params.requestId },
          'Async webhook script execution failed',
        );
      })
      .finally(() => {
        this.inFlightAsync.delete(task);
      });

    this.inFlightAsync.add(task);
  }

  async close(): Promise<void> {
    this.closed = true;
    this.closeController.abort();
    for (const entry of [...this.activeTimers]) {
      clearTimeout(entry.timer);
      entry.cancel();
    }
    this.activeTimers.clear();
    if (this.inFlightAsync.size > 0) {
      await Promise.allSettled([...this.inFlightAsync]);
    }
  }
}
