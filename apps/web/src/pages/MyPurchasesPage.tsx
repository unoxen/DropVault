import {
  Anchor,
  Center,
  CopyButton,
  Divider,
  Group,
  Loader,
  Modal,
  SegmentedControl,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { OrderStatus, OrderViewerRole, PayStatus, type MyOrderDto } from '@dropvault/shared';
import { Check, Copy, QrCode, ShoppingBag } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useMeQuery, useOrdersQuery, useReceiptQuery } from '../api/queries.js';
import {
  DvAlert,
  DvBadge,
  DvButton,
  DvCard,
  DvCountdown,
  DvQrCode,
  SessionErrorCard,
  formatDateTime,
  formatPrice,
  formatSerials,
} from '../components/ui/index.js';

type OrderTab = 'all' | 'confirmed' | 'reserved' | 'gifts';

export function MyPurchasesPage() {
  const meQuery = useMeQuery();
  const ordersQuery = useOrdersQuery(Boolean(meQuery.data));
  const [tab, setTab] = useState<OrderTab>('all');
  const [activeReceiptId, setActiveReceiptId] = useState<string | null>(null);

  const receiptQuery = useReceiptQuery(activeReceiptId);

  const items = ordersQuery.data?.items ?? [];
  const filteredItems = useMemo(() => {
    switch (tab) {
      case 'confirmed':
        return items.filter((o) => o.status === OrderStatus.CONFIRMED);
      case 'reserved':
        return items.filter((o) => o.status === OrderStatus.RESERVED);
      case 'gifts':
        return items.filter((o) => o.isGift);
      default:
        return items;
    }
  }, [items, tab]);

  if (meQuery.isLoading) {
    return (
      <Center py="xl">
        <Loader color="gold" />
      </Center>
    );
  }

  if (meQuery.isError) {
    return <SessionErrorCard error={meQuery.error} onRetry={() => void meQuery.refetch()} />;
  }

  if (!meQuery.data) {
    return <Navigate to="/login?next=%2Forders" replace />;
  }

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
        <Stack gap={4}>
          <Title order={1} size="h2" c="white">
            My Purchases
          </Title>
          <Text size="sm" c="dimmed">
            Your active reservations, confirmed drops, and gifts sent or received.
          </Text>
        </Stack>

        <SegmentedControl
          size="xs"
          value={tab}
          onChange={(val) => setTab(val as OrderTab)}
          data={[
            { value: 'all', label: `All (${items.length})` },
            {
              value: 'confirmed',
              label: `Confirmed (${items.filter((o) => o.status === OrderStatus.CONFIRMED).length})`,
            },
            {
              value: 'reserved',
              label: `Active holds (${items.filter((o) => o.status === OrderStatus.RESERVED).length})`,
            },
            {
              value: 'gifts',
              label: `Gifts (${items.filter((o) => o.isGift).length})`,
            },
          ]}
        />
      </Group>

      {ordersQuery.isError ? <DvAlert error={ordersQuery.error} /> : null}

      {ordersQuery.isLoading ? (
        <Center py="xl">
          <Loader color="gold" />
        </Center>
      ) : ordersQuery.data && filteredItems.length === 0 ? (
        <DvCard>
          <Stack align="center" gap="sm" py="lg">
            <ShoppingBag size={28} color="#64748b" />
            <Text fw={600} c="white">
              No orders in this view
            </Text>
            <Text size="sm" c="dimmed">
              Explore live and upcoming drops to reserve an edition.
            </Text>
            <DvButton component={Link} to="/" dvVariant="secondary">
              Browse drops
            </DvButton>
          </Stack>
        </DvCard>
      ) : filteredItems.length > 0 ? (
        <Stack gap="md">
          {filteredItems.map((order) => (
            <OrderRowCard
              key={order.id}
              order={order}
              serverTime={ordersQuery.data!.serverTime}
              onOpenReceipt={(receiptId) => setActiveReceiptId(receiptId)}
            />
          ))}
        </Stack>
      ) : null}

      <Modal
        opened={Boolean(activeReceiptId)}
        onClose={() => setActiveReceiptId(null)}
        title="Confirmed Receipt"
        centered
      >
        {receiptQuery.isLoading ? (
          <Center py="md">
            <Loader color="gold" />
          </Center>
        ) : receiptQuery.isError ? (
          <DvAlert error={receiptQuery.error} />
        ) : receiptQuery.data ? (
          <Stack gap="md" align="center">
            <DvQrCode value={receiptQuery.data.qrPayload} />
            <Stack gap={4} style={{ width: '100%' }}>
              <Text fw={700} c="white">
                {receiptQuery.data.offerTitle}
              </Text>
              <Text size="xs" c="dimmed">
                {receiptQuery.data.gameName} ·{' '}
                {receiptQuery.data.serials
                  ? formatSerials(receiptQuery.data.serials)
                  : `${receiptQuery.data.quantity} unit(s)`}
              </Text>
              {receiptQuery.data.isGift && receiptQuery.data.giftedBy ? (
                <Text size="xs" c="violet.3">
                  Gifted by {receiptQuery.data.giftedBy.displayName} (@
                  {receiptQuery.data.giftedBy.username})
                </Text>
              ) : null}
              <Divider color="#1e293b" my="xs" />
              <Group justify="space-between" gap="xs">
                <Text size="xs" className="dv-mono" c="gold.3" style={{ wordBreak: 'break-all' }}>
                  {receiptQuery.data.receiptId}
                </Text>
                <CopyButton value={receiptQuery.data.receiptId}>
                  {({ copied, copy }) => (
                    <DvButton
                      size="xs"
                      dvVariant="ghost"
                      leftSection={copied ? <Check size={12} /> : <Copy size={12} />}
                      onClick={copy}
                    >
                      {copied ? 'Copied' : 'Copy'}
                    </DvButton>
                  )}
                </CopyButton>
              </Group>
            </Stack>
          </Stack>
        ) : null}
      </Modal>
    </Stack>
  );
}

function OrderRowCard({
  order,
  serverTime,
  onOpenReceipt,
}: {
  order: MyOrderDto;
  serverTime: string;
  onOpenReceipt: (receiptId: string) => void;
}) {
  const counterpartyLabel = order.counterparty
    ? `${order.counterparty.displayName} (@${order.counterparty.username})`
    : undefined;

  return (
    <DvCard>
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs" wrap="wrap">
            <Text size="xs" fw={700} c="gold.3">
              {order.gameName}
            </Text>
            <DvBadge
              kind="viewerRole"
              value={order.viewerRole}
              counterpartyLabel={counterpartyLabel}
            />
            {order.viewerRole === OrderViewerRole.BUYER &&
            order.status === OrderStatus.CONFIRMED &&
            order.giftClaimStatus ? (
              <DvBadge kind="giftClaim" value={order.giftClaimStatus} />
            ) : null}
          </Group>
          <DvBadge kind="orderStatus" value={order.status} />
        </Group>

        <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
          <Stack gap={4}>
            <Anchor
              component={Link}
              to={`/orders/${order.id}`}
              fw={700}
              size="lg"
              c="white"
              underline="hover"
            >
              {order.offerTitle}
            </Anchor>
            <Text size="xs" c="dimmed" className="dv-tabular">
              {order.serials
                ? `Serials: ${formatSerials(order.serials)}`
                : `Quantity: ${order.quantity}`}{' '}
              · Created {formatDateTime(order.createdAt)}
              {order.confirmedAt ? ` · Confirmed ${formatDateTime(order.confirmedAt)}` : ''}
            </Text>
          </Stack>

          <Stack gap={4} align="flex-end">
            <Text size="lg" fw={800} c="white" className="dv-tabular dv-mono">
              {formatPrice(order.amountCents)}
            </Text>
            {order.status === OrderStatus.RESERVED ? (
              <Group gap="xs">
                <Text size="xs" c="cyan.3">
                  Expires in <DvCountdown targetIso={order.expiresAt} serverTimeIso={serverTime} />
                </Text>
                <DvButton component={Link} to={`/orders/${order.id}`} size="xs" dvVariant="primary">
                  Finish checkout
                </DvButton>
              </Group>
            ) : null}

            {order.status === OrderStatus.CONFIRMED &&
            order.receiptId !== null &&
            (order.viewerRole === OrderViewerRole.SELF ||
              order.viewerRole === OrderViewerRole.RECIPIENT) ? (
              <Group gap="xs">
                <DvButton
                  size="xs"
                  dvVariant="secondary"
                  leftSection={<QrCode size={14} />}
                  onClick={() => onOpenReceipt(order.receiptId!)}
                >
                  View receipt & QR
                </DvButton>
                <DvButton component={Link} to={`/orders/${order.id}`} size="xs" dvVariant="ghost">
                  Details
                </DvButton>
              </Group>
            ) : order.status !== OrderStatus.RESERVED ? (
              <DvButton component={Link} to={`/orders/${order.id}`} size="xs" dvVariant="ghost">
                Details
              </DvButton>
            ) : null}
          </Stack>
        </Group>

        {order.refundedLate ? (
          <DvAlert
            tone="warning"
            title={
              order.paymentStatus === PayStatus.REFUNDED
                ? 'Late payment refunded'
                : 'Late payment refund in progress'
            }
          >
            <Text size="xs">
              {order.status === OrderStatus.PAYMENT_FAILED
                ? order.paymentStatus === PayStatus.REFUNDED
                  ? 'Payment arrived after payment failed — refunded.'
                  : 'Payment arrived after payment failed — automatic refund in progress…'
                : order.paymentStatus === PayStatus.REFUNDED
                  ? 'Payment arrived after your reservation expired — refunded.'
                  : 'Payment arrived after your reservation expired — automatic refund in progress…'}
            </Text>
          </DvAlert>
        ) : null}
      </Stack>
    </DvCard>
  );
}
