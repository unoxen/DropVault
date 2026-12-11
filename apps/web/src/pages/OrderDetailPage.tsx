import {
  Anchor,
  Center,
  CopyButton,
  Divider,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { OrderStatus, OrderViewerRole, PayStatus } from '@dropvault/shared';
import { ArrowLeft, Check, Copy, CreditCard, Gift, Receipt, Timer } from 'lucide-react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useCheckoutMutation, useMeQuery, useOrderQuery, useReceiptQuery } from '../api/queries.js';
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

export function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const meQuery = useMeQuery();
  const orderQuery = useOrderQuery(id, Boolean(meQuery.data));
  const checkoutMutation = useCheckoutMutation(id ?? '');

  const order = orderQuery.data?.order;
  const shouldFetchReceipt =
    Boolean(order?.receiptId) &&
    order?.status === OrderStatus.CONFIRMED &&
    (order.viewerRole === OrderViewerRole.SELF || order.viewerRole === OrderViewerRole.RECIPIENT);

  const receiptQuery = useReceiptQuery(shouldFetchReceipt ? order?.receiptId : null);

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
    return <Navigate to={`/login?next=${encodeURIComponent(`/orders/${id ?? ''}`)}`} replace />;
  }

  if (orderQuery.isLoading) {
    return (
      <Center py="xl">
        <Loader color="gold" />
      </Center>
    );
  }

  if (orderQuery.isError || !orderQuery.data || !order) {
    return (
      <Stack gap="md">
        <Anchor component={Link} to="/orders" c="gold.3" size="sm">
          ← Back to My Purchases
        </Anchor>
        <DvAlert error={orderQuery.error} title="Unable to load order" />
      </Stack>
    );
  }

  const counterpartyLabel = order.counterparty
    ? `${order.counterparty.displayName} (@${order.counterparty.username})`
    : undefined;

  const handleCheckout = async () => {
    try {
      const res = await checkoutMutation.mutateAsync();
      window.location.assign(res.payUrl);
    } catch {
      // Error surfaced via checkoutMutation.error in DvAlert
    }
  };

  return (
    <Stack gap="lg">
      <Group justify="space-between" wrap="wrap">
        <Anchor
          component={Link}
          to="/orders"
          c="gold.3"
          size="sm"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <ArrowLeft size={15} />
          Back to My Purchases
        </Anchor>
        <Text size="xs" c="dimmed" className="dv-mono">
          Order {order.id}
        </Text>
      </Group>

      <DvCard>
        <Stack gap="md">
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Group gap="xs">
              <Text size="sm" fw={700} c="gold.3">
                {order.gameName}
              </Text>
              <DvBadge
                kind="viewerRole"
                value={order.viewerRole}
                counterpartyLabel={counterpartyLabel}
              />
            </Group>
            <DvBadge kind="orderStatus" value={order.status} />
          </Group>

          <Title order={1} size="h2" c="white">
            <Anchor component={Link} to={`/offers/${order.offerId}`} c="white" underline="hover">
              {order.offerTitle}
            </Anchor>
          </Title>

          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
            <Stack gap={2}>
              <Text size="xs" c="dimmed">
                Total amount
              </Text>
              <Text size="lg" fw={800} c="white" className="dv-tabular dv-mono">
                {formatPrice(order.amountCents)}
              </Text>
            </Stack>
            <Stack gap={2}>
              <Text size="xs" c="dimmed">
                Quantity
              </Text>
              <Text size="lg" fw={700} c="white" className="dv-tabular">
                {order.quantity}
              </Text>
            </Stack>
            <Stack gap={2}>
              <Text size="xs" c="dimmed">
                Edition / Stock
              </Text>
              <Text size="sm" c="gray.2" className="dv-mono">
                {order.serials ? formatSerials(order.serials) : 'Pooled unit'}
              </Text>
            </Stack>
            <Stack gap={2}>
              <Text size="xs" c="dimmed">
                Reserved at
              </Text>
              <Text size="sm" c="gray.2" className="dv-tabular">
                {formatDateTime(order.createdAt)}
              </Text>
            </Stack>
          </SimpleGrid>
        </Stack>
      </DvCard>

      {/* RESERVED STATE */}
      {order.status === OrderStatus.RESERVED ? (
        <DvCard>
          <Stack gap="md">
            <Group justify="space-between" align="center" wrap="wrap">
              <Group gap="xs">
                <Timer size={18} color="#22d3ee" />
                <Text fw={700} c="white">
                  Reservation expires in{' '}
                  <DvCountdown
                    targetIso={order.expiresAt}
                    serverTimeIso={orderQuery.data.serverTime}
                    c="cyan.3"
                  />
                </Text>
              </Group>
              <Text size="xs" c="dimmed">
                Polling status every 1s
              </Text>
            </Group>

            <Text size="xs" c="dimmed">
              Reservations cannot be extended; unpaid units return to stock when the timer ends.
            </Text>

            {order.paymentStatus === PayStatus.PENDING ? (
              <DvAlert tone="info" title="Awaiting signed payment webhook">
                <Text size="sm">
                  Payment submitted — waiting for signed payment webhook confirmation…
                </Text>
              </DvAlert>
            ) : null}

            {checkoutMutation.isError ? <DvAlert error={checkoutMutation.error} /> : null}

            <Group>
              <DvButton
                size="md"
                leftSection={<CreditCard size={16} />}
                loading={checkoutMutation.isPending}
                onClick={() => void handleCheckout()}
              >
                Proceed to payment
              </DvButton>
            </Group>
          </Stack>
        </DvCard>
      ) : null}

      {/* CONFIRMED STATE: SELF OR RECIPIENT RECEIPT */}
      {order.status === OrderStatus.CONFIRMED &&
      (order.viewerRole === OrderViewerRole.SELF ||
        order.viewerRole === OrderViewerRole.RECIPIENT) ? (
        <DvCard>
          <Stack gap="md">
            <Group gap="xs">
              <Receipt size={18} color="#fbbf24" />
              <Title order={3} size="h4" c="white">
                Confirmed Receipt
              </Title>
            </Group>

            {receiptQuery.isLoading ? (
              <Loader size="sm" color="gold" />
            ) : receiptQuery.isError ? (
              <DvAlert error={receiptQuery.error} />
            ) : receiptQuery.data ? (
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg" style={{ alignItems: 'center' }}>
                <Stack gap="xs">
                  <Text size="xs" c="dimmed">
                    Receipt ID
                  </Text>
                  <Group gap="xs">
                    <Text size="sm" fw={700} c="gold.3" className="dv-mono">
                      {receiptQuery.data.receiptId}
                    </Text>
                    <CopyButton value={receiptQuery.data.receiptId}>
                      {({ copied, copy }) => (
                        <DvButton
                          size="xs"
                          dvVariant="ghost"
                          leftSection={copied ? <Check size={13} /> : <Copy size={13} />}
                          onClick={copy}
                        >
                          {copied ? 'Copied' : 'Copy'}
                        </DvButton>
                      )}
                    </CopyButton>
                  </Group>

                  <Divider color="#1e293b" />

                  <Text size="sm" c="gray.2">
                    Recipient:{' '}
                    <strong>
                      {receiptQuery.data.recipient.displayName} (@
                      {receiptQuery.data.recipient.username})
                    </strong>
                  </Text>
                  {receiptQuery.data.isGift && receiptQuery.data.giftedBy ? (
                    <Text size="sm" c="violet.3">
                      Gifted by {receiptQuery.data.giftedBy.displayName} (@
                      {receiptQuery.data.giftedBy.username})
                    </Text>
                  ) : null}
                  {receiptQuery.data.serials ? (
                    <Text size="sm" c="gray.2" className="dv-mono">
                      Serials: {formatSerials(receiptQuery.data.serials)}
                    </Text>
                  ) : (
                    <Text size="sm" c="gray.2">
                      Quantity: {receiptQuery.data.quantity}
                    </Text>
                  )}
                  <Text size="xs" c="dimmed" className="dv-tabular">
                    Confirmed {formatDateTime(receiptQuery.data.confirmedAt)}
                  </Text>
                </Stack>

                <Center>
                  <DvQrCode value={receiptQuery.data.qrPayload} />
                </Center>
              </SimpleGrid>
            ) : null}
          </Stack>
        </DvCard>
      ) : null}

      {/* CONFIRMED GIFT AS BUYER (NO RECEIPT OR QR) */}
      {order.status === OrderStatus.CONFIRMED && order.viewerRole === OrderViewerRole.BUYER ? (
        <DvCard>
          <Stack gap="md">
            <Group justify="space-between" wrap="wrap">
              <Group gap="xs">
                <Gift size={18} color="#fbbf24" />
                <Title order={3} size="h4" c="white">
                  Gift Delivery Status
                </Title>
              </Group>
              {order.giftClaimStatus ? (
                <DvBadge kind="giftClaim" value={order.giftClaimStatus} />
              ) : null}
            </Group>

            <Text size="sm" c="gray.2">
              Gift to{' '}
              <strong>
                {order.counterparty?.displayName} (@{order.counterparty?.username})
              </strong>
              . Only the recipient can access the receipt and QR code.
            </Text>

            {order.giftClaimedAt ? (
              <Text size="xs" c="teal.3" className="dv-tabular">
                Opened at {formatDateTime(order.giftClaimedAt)}
              </Text>
            ) : order.giftClaimExpiresAt ? (
              <Text size="xs" c="dimmed" className="dv-tabular">
                Claim link expires {formatDateTime(order.giftClaimExpiresAt)}
              </Text>
            ) : null}

            <DvAlert tone="info" title="Where to find the mock gift link">
              <Text size="xs">
                Gift claim links are logged by the API server instead of sent by email:{' '}
                <code className="dv-mono">docker compose logs api | grep gift.link_issued</code>
              </Text>
            </DvAlert>
          </Stack>
        </DvCard>
      ) : null}

      {/* EXPIRED / LATE REFUND / PAYMENT FAILED */}
      {order.refundedLate ? (
        <DvAlert
          tone="warning"
          title={
            order.paymentStatus === PayStatus.REFUNDED
              ? 'Late payment refunded'
              : 'Late payment refund in progress'
          }
        >
          <Stack gap={4}>
            <Text size="sm">
              {order.status === OrderStatus.PAYMENT_FAILED
                ? order.paymentStatus === PayStatus.REFUNDED
                  ? 'Payment arrived after payment failed — refunded.'
                  : 'Payment arrived after payment failed — automatic refund in progress…'
                : order.paymentStatus === PayStatus.REFUNDED
                  ? 'Payment arrived after your reservation expired — refunded.'
                  : 'Payment arrived after your reservation expired — automatic refund in progress…'}
            </Text>
            <Text size="xs" c="dimmed">
              No receipt was issued and your purchase limit was not consumed.
            </Text>
          </Stack>
        </DvAlert>
      ) : order.status === OrderStatus.EXPIRED ? (
        <DvAlert tone="info" title="Reservation expired">
          <Stack gap="xs">
            <Text size="sm">Reservation expired — units returned to stock.</Text>
            <Anchor component={Link} to={`/offers/${order.offerId}`} c="gold.3" size="sm">
              Return to offer →
            </Anchor>
          </Stack>
        </DvAlert>
      ) : order.status === OrderStatus.PAYMENT_FAILED ? (
        <DvAlert tone="error" title="Payment failed">
          <Stack gap="xs">
            <Text size="sm">Payment failed — units returned to stock.</Text>
            <Anchor component={Link} to={`/offers/${order.offerId}`} c="gold.3" size="sm">
              Return to offer →
            </Anchor>
          </Stack>
        </DvAlert>
      ) : null}
    </Stack>
  );
}
