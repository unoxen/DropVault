import { randomBytes } from 'node:crypto';
import type { MockDeliveryRecordDto } from '@dropvault/shared';

export interface RefundRecord {
  idempotencyKey: string;
  paymentId: string;
  amountCents: number;
  refundRef: string;
  createdAt: string;
}

export type CreateOrGetRefundResult =
  | { status: 'created'; refundRef: string }
  | { status: 'replay'; refundRef: string }
  | { status: 'conflict' };

export class MockStore {
  private readonly maxDeliveries: number;
  private readonly maxRefunds: number;
  private readonly deliveryOrder: string[] = [];
  private readonly deliveriesByPayment = new Map<string, MockDeliveryRecordDto[]>();
  private readonly refunds = new Map<string, RefundRecord>();

  constructor(options?: { maxDeliveries?: number; maxRefunds?: number }) {
    this.maxDeliveries = options?.maxDeliveries ?? 2000;
    this.maxRefunds = options?.maxRefunds ?? 10_000;
  }

  addDelivery(record: MockDeliveryRecordDto): void {
    if (this.deliveryOrder.length >= this.maxDeliveries) {
      const oldestPaymentId = this.deliveryOrder.shift();
      if (oldestPaymentId !== undefined) {
        const list = this.deliveriesByPayment.get(oldestPaymentId);
        if (list) {
          list.shift();
          if (list.length === 0) {
            this.deliveriesByPayment.delete(oldestPaymentId);
          }
        }
      }
    }

    this.deliveryOrder.push(record.paymentId);
    let list = this.deliveriesByPayment.get(record.paymentId);
    if (!list) {
      list = [];
      this.deliveriesByPayment.set(record.paymentId, list);
    }
    list.push(record);
  }

  getDeliveries(paymentId: string): MockDeliveryRecordDto[] {
    return [...(this.deliveriesByPayment.get(paymentId) ?? [])];
  }

  createOrGetRefund(params: {
    idempotencyKey: string;
    paymentId: string;
    amountCents: number;
  }): CreateOrGetRefundResult {
    const existing = this.refunds.get(params.idempotencyKey);
    if (existing) {
      if (existing.paymentId === params.paymentId && existing.amountCents === params.amountCents) {
        return { status: 'replay', refundRef: existing.refundRef };
      }
      return { status: 'conflict' };
    }

    if (this.refunds.size >= this.maxRefunds) {
      const oldestKey = this.refunds.keys().next().value;
      if (oldestKey !== undefined) {
        this.refunds.delete(oldestKey);
      }
    }

    const refundRef = `rfnd_${randomBytes(12).toString('base64url')}`;
    this.refunds.set(params.idempotencyKey, {
      idempotencyKey: params.idempotencyKey,
      paymentId: params.paymentId,
      amountCents: params.amountCents,
      refundRef,
      createdAt: new Date().toISOString(),
    });
    return { status: 'created', refundRef };
  }
}
