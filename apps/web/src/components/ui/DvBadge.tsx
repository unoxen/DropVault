import { Badge, type BadgeProps } from '@mantine/core';
import type {
  DropState,
  GiftClaimStatus,
  OrderStatus,
  OrderViewerRole,
  PayStatus,
  StockType,
  WebhookEventResult,
} from '@dropvault/shared';

type DropBadgeProps = { kind: 'dropState'; value: DropState } & Omit<
  BadgeProps,
  'children' | 'color'
>;
type OrderBadgeProps = { kind: 'orderStatus'; value: OrderStatus } & Omit<
  BadgeProps,
  'children' | 'color'
>;
type StockBadgeProps = { kind: 'stockType'; value: StockType } & Omit<
  BadgeProps,
  'children' | 'color'
>;
type GiftClaimBadgeProps = { kind: 'giftClaim'; value: GiftClaimStatus } & Omit<
  BadgeProps,
  'children' | 'color'
>;
type RoleBadgeProps = {
  kind: 'viewerRole';
  value: OrderViewerRole;
  counterpartyLabel?: string;
} & Omit<BadgeProps, 'children' | 'color'>;
type PayBadgeProps = { kind: 'payStatus'; value: PayStatus } & Omit<
  BadgeProps,
  'children' | 'color'
>;
type WebhookResultBadgeProps = { kind: 'webhookResult'; value: WebhookEventResult } & Omit<
  BadgeProps,
  'children' | 'color'
>;
type CustomBadgeProps = {
  kind: 'custom';
  color?: BadgeProps['color'];
  label: string;
} & Omit<BadgeProps, 'children' | 'color'>;

export type DvBadgeProps =
  | DropBadgeProps
  | OrderBadgeProps
  | StockBadgeProps
  | GiftClaimBadgeProps
  | RoleBadgeProps
  | PayBadgeProps
  | WebhookResultBadgeProps
  | CustomBadgeProps;

export function DvBadge(props: DvBadgeProps) {
  if (props.kind === 'dropState') {
    const { kind: _, value, ...rest } = props;
    const cfg: Record<DropState, { color: string; label: string; variant: BadgeProps['variant'] }> =
      {
        live: { color: 'cyan', label: 'LIVE', variant: 'light' },
        upcoming: { color: 'gold', label: 'UPCOMING', variant: 'light' },
        sold_out: { color: 'orange', label: 'SOLD OUT', variant: 'light' },
        ended: { color: 'gray', label: 'ENDED', variant: 'outline' },
      };
    const { color, label, variant } = cfg[value];
    return (
      <Badge color={color} variant={variant} size="sm" {...rest}>
        {label}
      </Badge>
    );
  }

  if (props.kind === 'orderStatus') {
    const { kind: _, value, ...rest } = props;
    const cfg: Record<OrderStatus, { color: string; label: string }> = {
      reserved: { color: 'cyan', label: 'RESERVED' },
      confirmed: { color: 'teal', label: 'CONFIRMED' },
      expired: { color: 'gray', label: 'EXPIRED' },
      payment_failed: { color: 'red', label: 'PAYMENT FAILED' },
    };
    const { color, label } = cfg[value];
    return (
      <Badge color={color} variant="light" size="sm" {...rest}>
        {label}
      </Badge>
    );
  }

  if (props.kind === 'stockType') {
    const { kind: _, value, ...rest } = props;
    return (
      <Badge color={value === 'numbered' ? 'gold' : 'gray'} variant="outline" size="xs" {...rest}>
        {value === 'numbered' ? 'Numbered' : 'Pooled'}
      </Badge>
    );
  }

  if (props.kind === 'giftClaim') {
    const { kind: _, value, ...rest } = props;
    const cfg: Record<GiftClaimStatus, { color: string; label: string }> = {
      sent: { color: 'cyan', label: 'Link sent' },
      opened: { color: 'teal', label: 'Opened' },
      link_expired: { color: 'orange', label: 'Link expired' },
    };
    const { color, label } = cfg[value];
    return (
      <Badge color={color} variant="light" size="sm" {...rest}>
        {label}
      </Badge>
    );
  }

  if (props.kind === 'viewerRole') {
    const { kind: _, value, counterpartyLabel, ...rest } = props;
    if (value === 'self') return null;
    const label =
      value === 'buyer'
        ? `Gift to ${counterpartyLabel ?? 'recipient'}`
        : `Gift from ${counterpartyLabel ?? 'sender'}`;
    return (
      <Badge color={value === 'buyer' ? 'gold' : 'violet'} variant="light" size="sm" {...rest}>
        {label}
      </Badge>
    );
  }

  if (props.kind === 'payStatus') {
    const { kind: _, value, ...rest } = props;
    const cfg: Record<PayStatus, { color: string; label: string }> = {
      pending: { color: 'cyan', label: 'PENDING' },
      succeeded: { color: 'teal', label: 'SUCCEEDED' },
      failed: { color: 'red', label: 'FAILED' },
      refund_pending: { color: 'orange', label: 'REFUND PENDING' },
      refunded: { color: 'violet', label: 'REFUNDED' },
    };
    const { color, label } = cfg[value];
    return (
      <Badge color={color} variant="light" size="sm" {...rest}>
        {label}
      </Badge>
    );
  }

  if (props.kind === 'webhookResult') {
    const { kind: _, value, ...rest } = props;
    const cfg: Record<WebhookEventResult, { color: string; label: string }> = {
      applied: { color: 'teal', label: 'APPLIED' },
      duplicate: { color: 'gray', label: 'DUPLICATE' },
      ignored_stale: { color: 'yellow', label: 'IGNORED STALE' },
      late_refund: { color: 'orange', label: 'LATE REFUND' },
      unknown_payment: { color: 'red', label: 'UNKNOWN PAYMENT' },
    };
    const { color, label } = cfg[value];
    return (
      <Badge color={color} variant="light" size="sm" {...rest}>
        {label}
      </Badge>
    );
  }

  const { kind: _, color = 'gray', label, ...rest } = props;
  return (
    <Badge color={color} variant="light" size="sm" {...rest}>
      {label}
    </Badge>
  );
}
