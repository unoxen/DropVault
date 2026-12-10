import { PayStatus, WebhookEventResult, WebhookEventType } from '@dropvault/shared';

export type PaymentTransitionAction =
  'confirm_order' | 'fail_and_release_order' | 'mark_refund_pending' | 'none';

export interface PaymentTransitionDecision {
  nextStatus: PayStatus;
  action: PaymentTransitionAction;
  webhookResult: WebhookEventResult;
}

export function nextPaymentState(input: {
  currentStatus: PayStatus;
  eventType: WebhookEventType;
  orderConfirmable: boolean;
  isExactDuplicate: boolean;
}): PaymentTransitionDecision {
  const { currentStatus, eventType, orderConfirmable, isExactDuplicate } = input;

  if (isExactDuplicate) {
    return {
      nextStatus: currentStatus,
      action: 'none',
      webhookResult: WebhookEventResult.DUPLICATE,
    };
  }

  switch (currentStatus) {
    case PayStatus.PENDING:
      if (eventType === WebhookEventType.PAYMENT_SUCCEEDED) {
        return orderConfirmable
          ? {
              nextStatus: PayStatus.SUCCEEDED,
              action: 'confirm_order',
              webhookResult: WebhookEventResult.APPLIED,
            }
          : {
              nextStatus: PayStatus.REFUND_PENDING,
              action: 'mark_refund_pending',
              webhookResult: WebhookEventResult.LATE_REFUND,
            };
      }
      return {
        nextStatus: PayStatus.FAILED,
        action: 'fail_and_release_order',
        webhookResult: WebhookEventResult.APPLIED,
      };

    case PayStatus.FAILED:
      if (eventType === WebhookEventType.PAYMENT_SUCCEEDED) {
        // Captured money always dominates a prior failure and triggers an automatic refund.
        return {
          nextStatus: PayStatus.REFUND_PENDING,
          action: 'mark_refund_pending',
          webhookResult: WebhookEventResult.LATE_REFUND,
        };
      }
      return {
        nextStatus: PayStatus.FAILED,
        action: 'none',
        webhookResult: WebhookEventResult.DUPLICATE,
      };

    case PayStatus.SUCCEEDED:
    case PayStatus.REFUND_PENDING:
    case PayStatus.REFUNDED:
      if (eventType === WebhookEventType.PAYMENT_SUCCEEDED) {
        return {
          nextStatus: currentStatus,
          action: 'none',
          webhookResult: WebhookEventResult.DUPLICATE,
        };
      }
      return {
        nextStatus: currentStatus,
        action: 'none',
        webhookResult: WebhookEventResult.IGNORED_STALE,
      };
  }
}
