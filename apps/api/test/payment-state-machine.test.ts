import { PayStatus, WebhookEventResult, WebhookEventType } from '@dropvault/shared';
import { describe, expect, it } from 'vitest';
import { nextPaymentState, type PaymentTransitionDecision } from '../src/payments/state-machine.js';

describe('nextPaymentState state machine (exhaustive)', () => {
  const cases: Array<{
    currentStatus: PayStatus;
    eventType: WebhookEventType;
    orderConfirmable: boolean;
    isExactDuplicate: boolean;
    expected: PaymentTransitionDecision;
  }> = [
    // Exact duplicate short-circuits every status/event/confirmable cell
    ...(
      [
        PayStatus.PENDING,
        PayStatus.SUCCEEDED,
        PayStatus.FAILED,
        PayStatus.REFUND_PENDING,
        PayStatus.REFUNDED,
      ] as const
    ).flatMap((currentStatus) =>
      ([WebhookEventType.PAYMENT_SUCCEEDED, WebhookEventType.PAYMENT_FAILED] as const).flatMap(
        (eventType) =>
          ([true, false] as const).map((orderConfirmable) => ({
            currentStatus,
            eventType,
            orderConfirmable,
            isExactDuplicate: true,
            expected: {
              nextStatus: currentStatus,
              action: 'none' as const,
              webhookResult: WebhookEventResult.DUPLICATE,
            },
          })),
      ),
    ),

    // Non-duplicate: PENDING
    {
      currentStatus: PayStatus.PENDING,
      eventType: WebhookEventType.PAYMENT_SUCCEEDED,
      orderConfirmable: true,
      isExactDuplicate: false,
      expected: {
        nextStatus: PayStatus.SUCCEEDED,
        action: 'confirm_order',
        webhookResult: WebhookEventResult.APPLIED,
      },
    },
    {
      currentStatus: PayStatus.PENDING,
      eventType: WebhookEventType.PAYMENT_SUCCEEDED,
      orderConfirmable: false,
      isExactDuplicate: false,
      expected: {
        nextStatus: PayStatus.REFUND_PENDING,
        action: 'mark_refund_pending',
        webhookResult: WebhookEventResult.LATE_REFUND,
      },
    },
    {
      currentStatus: PayStatus.PENDING,
      eventType: WebhookEventType.PAYMENT_FAILED,
      orderConfirmable: true,
      isExactDuplicate: false,
      expected: {
        nextStatus: PayStatus.FAILED,
        action: 'fail_and_release_order',
        webhookResult: WebhookEventResult.APPLIED,
      },
    },
    {
      currentStatus: PayStatus.PENDING,
      eventType: WebhookEventType.PAYMENT_FAILED,
      orderConfirmable: false,
      isExactDuplicate: false,
      expected: {
        nextStatus: PayStatus.FAILED,
        action: 'fail_and_release_order',
        webhookResult: WebhookEventResult.APPLIED,
      },
    },

    // Non-duplicate: FAILED
    {
      currentStatus: PayStatus.FAILED,
      eventType: WebhookEventType.PAYMENT_SUCCEEDED,
      orderConfirmable: true,
      isExactDuplicate: false,
      expected: {
        nextStatus: PayStatus.REFUND_PENDING,
        action: 'mark_refund_pending',
        webhookResult: WebhookEventResult.LATE_REFUND,
      },
    },
    {
      currentStatus: PayStatus.FAILED,
      eventType: WebhookEventType.PAYMENT_SUCCEEDED,
      orderConfirmable: false,
      isExactDuplicate: false,
      expected: {
        nextStatus: PayStatus.REFUND_PENDING,
        action: 'mark_refund_pending',
        webhookResult: WebhookEventResult.LATE_REFUND,
      },
    },
    {
      currentStatus: PayStatus.FAILED,
      eventType: WebhookEventType.PAYMENT_FAILED,
      orderConfirmable: true,
      isExactDuplicate: false,
      expected: {
        nextStatus: PayStatus.FAILED,
        action: 'none',
        webhookResult: WebhookEventResult.DUPLICATE,
      },
    },
    {
      currentStatus: PayStatus.FAILED,
      eventType: WebhookEventType.PAYMENT_FAILED,
      orderConfirmable: false,
      isExactDuplicate: false,
      expected: {
        nextStatus: PayStatus.FAILED,
        action: 'none',
        webhookResult: WebhookEventResult.DUPLICATE,
      },
    },

    // Non-duplicate: SUCCEEDED, REFUND_PENDING, REFUNDED
    ...([PayStatus.SUCCEEDED, PayStatus.REFUND_PENDING, PayStatus.REFUNDED] as const).flatMap(
      (currentStatus) => [
        {
          currentStatus,
          eventType: WebhookEventType.PAYMENT_SUCCEEDED,
          orderConfirmable: true,
          isExactDuplicate: false,
          expected: {
            nextStatus: currentStatus,
            action: 'none' as const,
            webhookResult: WebhookEventResult.DUPLICATE,
          },
        },
        {
          currentStatus,
          eventType: WebhookEventType.PAYMENT_SUCCEEDED,
          orderConfirmable: false,
          isExactDuplicate: false,
          expected: {
            nextStatus: currentStatus,
            action: 'none' as const,
            webhookResult: WebhookEventResult.DUPLICATE,
          },
        },
        {
          currentStatus,
          eventType: WebhookEventType.PAYMENT_FAILED,
          orderConfirmable: true,
          isExactDuplicate: false,
          expected: {
            nextStatus: currentStatus,
            action: 'none' as const,
            webhookResult: WebhookEventResult.IGNORED_STALE,
          },
        },
        {
          currentStatus,
          eventType: WebhookEventType.PAYMENT_FAILED,
          orderConfirmable: false,
          isExactDuplicate: false,
          expected: {
            nextStatus: currentStatus,
            action: 'none' as const,
            webhookResult: WebhookEventResult.IGNORED_STALE,
          },
        },
      ],
    ),
  ];

  it('covers all 40 combinations of status x eventType x orderConfirmable x isExactDuplicate', () => {
    expect(cases).toHaveLength(40);
    for (const c of cases) {
      const actual = nextPaymentState({
        currentStatus: c.currentStatus,
        eventType: c.eventType,
        orderConfirmable: c.orderConfirmable,
        isExactDuplicate: c.isExactDuplicate,
      });
      expect(actual).toEqual(c.expected);
    }
  });
});
