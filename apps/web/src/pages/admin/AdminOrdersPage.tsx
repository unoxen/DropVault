import {
  Anchor,
  Center,
  Group,
  Loader,
  Pagination,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import {
  CatalogSort,
  OrderStatus,
  OrderStatusSchema,
  PayStatus,
  PayStatusSchema,
} from '@dropvault/shared';
import { ChevronDown, ChevronUp, RefreshCw, RotateCcw } from 'lucide-react';
import { Fragment, useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { AdminOrdersParams } from '../../api/client.js';
import { useAdminOrdersQuery, useOffersQuery } from '../../api/queries.js';
import {
  DvAlert,
  DvBadge,
  DvButton,
  DvCard,
  formatDateTime,
  formatPrice,
  formatSerials,
} from '../../components/ui/index.js';

const PAGE_SIZE = 25;

const ORDER_STATUS_OPTIONS = [
  { value: OrderStatus.RESERVED, label: 'Reserved' },
  { value: OrderStatus.CONFIRMED, label: 'Confirmed' },
  { value: OrderStatus.EXPIRED, label: 'Expired' },
  { value: OrderStatus.PAYMENT_FAILED, label: 'Payment Failed' },
];

const PAYMENT_STATUS_OPTIONS = [
  { value: PayStatus.PENDING, label: 'Pending' },
  { value: PayStatus.SUCCEEDED, label: 'Succeeded' },
  { value: PayStatus.FAILED, label: 'Failed' },
  { value: PayStatus.REFUND_PENDING, label: 'Refund Pending' },
  { value: PayStatus.REFUNDED, label: 'Refunded' },
];

export function AdminOrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const offerId = searchParams.get('offerId')?.trim() || undefined;

  const rawStatus = searchParams.get('status');
  const parsedStatus = rawStatus ? OrderStatusSchema.safeParse(rawStatus) : null;
  const status = parsedStatus?.success ? parsedStatus.data : undefined;

  const rawPayStatus = searchParams.get('paymentStatus');
  const parsedPayStatus = rawPayStatus ? PayStatusSchema.safeParse(rawPayStatus) : null;
  const paymentStatus = parsedPayStatus?.success ? parsedPayStatus.data : undefined;

  const rawPage = Number.parseInt(searchParams.get('page') ?? '1', 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;

  const filters: AdminOrdersParams = useMemo(
    () => ({
      ...(offerId ? { offerId } : {}),
      ...(status ? { status } : {}),
      ...(paymentStatus ? { paymentStatus } : {}),
      page,
      pageSize: PAGE_SIZE,
    }),
    [offerId, status, paymentStatus, page],
  );

  const offersQuery = useOffersQuery({
    sort: CatalogSort.OPENS_AT_DESC,
    page: 1,
    pageSize: 100,
  });
  const ordersQuery = useAdminOrdersQuery(filters);

  const offerOptions = useMemo(() => {
    const base = (offersQuery.data?.items ?? []).map((o) => ({
      value: o.id,
      label: `${o.title} (${o.gameName})`,
    }));
    if (offerId && !base.some((opt) => opt.value === offerId)) {
      base.unshift({ value: offerId, label: `Offer ${offerId.slice(0, 8)}…` });
    }
    return base;
  }, [offersQuery.data, offerId]);

  const updateParams = useCallback(
    (mutator: (sp: URLSearchParams) => void, resetPage = true) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          mutator(next);
          if (resetPage) {
            next.delete('page');
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleReset = () => {
    setSearchParams({}, { replace: true });
  };

  const toggleExpanded = (orderId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  };

  const hasFilters = Boolean(offerId || status || paymentStatus);
  const data = ordersQuery.data;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const startIdx = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const endIdx = data ? Math.min(data.total, data.page * data.pageSize) : 0;

  return (
    <Stack gap="lg">
      <DvCard>
        <Stack gap="md">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Stack gap={2}>
              <Title order={2} size="h3" c="white">
                Orders & Webhook History
              </Title>
              <Text size="xs" c="dimmed">
                Filter reservations, payments, late refunds, and per-payment webhook deliveries.
              </Text>
            </Stack>

            <Group gap="xs">
              <DvButton
                type="button"
                size="xs"
                dvVariant="ghost"
                leftSection={<RotateCcw size={14} />}
                disabled={!hasFilters}
                onClick={handleReset}
              >
                Reset filters
              </DvButton>
              <DvButton
                type="button"
                size="xs"
                dvVariant="secondary"
                leftSection={<RefreshCw size={14} />}
                loading={ordersQuery.isFetching}
                onClick={() => void ordersQuery.refetch()}
              >
                Refresh
              </DvButton>
            </Group>
          </Group>

          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            <Select
              label="Offer"
              placeholder="All offers"
              clearable
              searchable
              data={offerOptions}
              value={offerId ?? null}
              comboboxProps={{ transitionProps: { duration: 0 }, hideDetached: false }}
              onChange={(val) =>
                updateParams((sp) => {
                  if (val) sp.set('offerId', val);
                  else sp.delete('offerId');
                })
              }
            />

            <Select
              label="Order status"
              placeholder="All order statuses"
              clearable
              data={ORDER_STATUS_OPTIONS}
              value={status ?? null}
              comboboxProps={{ transitionProps: { duration: 0 }, hideDetached: false }}
              onChange={(val) =>
                updateParams((sp) => {
                  if (val) sp.set('status', val);
                  else sp.delete('status');
                })
              }
            />

            <Select
              label="Payment status"
              placeholder="All payment statuses"
              clearable
              data={PAYMENT_STATUS_OPTIONS}
              value={paymentStatus ?? null}
              comboboxProps={{ transitionProps: { duration: 0 }, hideDetached: false }}
              onChange={(val) =>
                updateParams((sp) => {
                  if (val) sp.set('paymentStatus', val);
                  else sp.delete('paymentStatus');
                })
              }
            />
          </SimpleGrid>
        </Stack>
      </DvCard>

      {ordersQuery.isError ? (
        <DvAlert error={ordersQuery.error} title="Unable to load orders" />
      ) : null}

      <Group justify="space-between" align="center">
        <Text size="sm" c="dimmed" className="dv-tabular">
          {data
            ? data.total === 0
              ? '0 orders found'
              : data.items.length === 0
                ? `Showing 0 of ${data.total} orders`
                : `Showing ${startIdx}–${endIdx} of ${data.total} orders`
            : 'Loading orders…'}
        </Text>
        {ordersQuery.isFetching ? <Loader size="xs" color="gold" /> : null}
      </Group>

      {ordersQuery.isLoading ? (
        <Center py="xl">
          <Loader color="gold" />
        </Center>
      ) : data && data.items.length === 0 ? (
        <DvCard>
          <Stack align="center" gap="sm" py="lg">
            <Text fw={600} c="white">
              No orders found
            </Text>
            <Text size="sm" c="dimmed">
              Try clearing active filters or refreshing after a reservation is created.
            </Text>
            {page > 1 || hasFilters ? (
              <Group gap="xs">
                {page > 1 ? (
                  <DvButton
                    type="button"
                    dvVariant="secondary"
                    onClick={() => updateParams(() => {}, true)}
                  >
                    Go to page 1
                  </DvButton>
                ) : null}
                {hasFilters ? (
                  <DvButton type="button" dvVariant="secondary" onClick={handleReset}>
                    Reset all filters
                  </DvButton>
                ) : null}
              </Group>
            ) : null}
          </Stack>
        </DvCard>
      ) : data ? (
        <DvCard p={0}>
          <Table.ScrollContainer minWidth={860}>
            <Table highlightOnHover verticalSpacing="sm" horizontalSpacing="md">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th scope="col">Webhooks</Table.Th>
                  <Table.Th scope="col">Offer & Order</Table.Th>
                  <Table.Th scope="col">Player / Gift</Table.Th>
                  <Table.Th scope="col">Units & Amount</Table.Th>
                  <Table.Th scope="col">Order Status</Table.Th>
                  <Table.Th scope="col">Payment Status</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.items.map((order) => {
                  const isExpanded = expandedIds.has(order.id);
                  return (
                    <Fragment key={order.id}>
                      <Table.Tr>
                        <Table.Td>
                          <DvButton
                            type="button"
                            size="xs"
                            dvVariant={isExpanded ? 'secondary' : 'ghost'}
                            aria-expanded={isExpanded}
                            aria-label={`Toggle webhook history for order ${order.id}`}
                            rightSection={
                              isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                            }
                            onClick={() => toggleExpanded(order.id)}
                          >
                            {order.webhookEvents.length}
                          </DvButton>
                        </Table.Td>

                        <Table.Td>
                          <Stack gap={2}>
                            <Anchor
                              component={Link}
                              to={`/admin/stock?offerId=${encodeURIComponent(order.offerId)}`}
                              size="sm"
                              fw={600}
                              c="gold.3"
                            >
                              {order.offerTitle}
                            </Anchor>
                            <Text size="xs" c="dimmed" className="dv-mono" title={order.id}>
                              {order.id.slice(0, 8)}…
                            </Text>
                            <Text size="xs" c="dimmed" className="dv-tabular">
                              Created {formatDateTime(order.createdAt)}
                            </Text>
                            {order.confirmedAt ? (
                              <Text size="xs" c="teal.3" className="dv-tabular">
                                Confirmed {formatDateTime(order.confirmedAt)}
                              </Text>
                            ) : null}
                          </Stack>
                        </Table.Td>

                        <Table.Td>
                          <Stack gap={4}>
                            <Text size="sm" c="white">
                              {order.buyer.displayName}{' '}
                              <Text span size="xs" c="dimmed">
                                (@{order.buyer.username})
                              </Text>
                            </Text>
                            {order.isGift ? (
                              <DvBadge
                                kind="custom"
                                color="violet"
                                label={`Gift → ${order.recipient.displayName} (@${order.recipient.username})`}
                              />
                            ) : null}
                          </Stack>
                        </Table.Td>

                        <Table.Td>
                          <Stack gap={2}>
                            <Text size="sm" c="gray.2" className="dv-tabular">
                              {order.serials
                                ? formatSerials(order.serials)
                                : `Qty ${order.quantity}`}
                            </Text>
                            <Text size="sm" fw={700} c="white" className="dv-tabular dv-mono">
                              {formatPrice(order.amountCents)}
                            </Text>
                          </Stack>
                        </Table.Td>

                        <Table.Td>
                          <Stack gap={4}>
                            <DvBadge kind="orderStatus" value={order.status} />
                            {order.receiptId ? (
                              <Text size="xs" c="dimmed" className="dv-mono">
                                {order.receiptId}
                              </Text>
                            ) : null}
                          </Stack>
                        </Table.Td>

                        <Table.Td>
                          {order.payment === null ? (
                            <Text size="xs" c="dimmed">
                              No checkout
                            </Text>
                          ) : (
                            <Stack gap={4}>
                              <Group gap={6} wrap="wrap">
                                <DvBadge kind="payStatus" value={order.payment.status} />
                                {order.refundedLate ? (
                                  <DvBadge kind="custom" color="orange" label="Late refund" />
                                ) : null}
                              </Group>
                              {order.payment.refundRef ? (
                                <Text size="xs" c="orange.3" className="dv-mono">
                                  {order.payment.refundRef}
                                </Text>
                              ) : null}
                            </Stack>
                          )}
                        </Table.Td>
                      </Table.Tr>

                      {isExpanded ? (
                        <Table.Tr>
                          <Table.Td colSpan={6} style={{ backgroundColor: '#0b1120' }}>
                            <Stack gap="sm" p="xs">
                              {order.payment ? (
                                <Group gap="lg" wrap="wrap">
                                  <Text size="xs" c="dimmed">
                                    Payment ID:{' '}
                                    <Text span c="gray.2" className="dv-mono">
                                      {order.payment.id}
                                    </Text>
                                  </Text>
                                  <Text size="xs" c="dimmed">
                                    Status:{' '}
                                    <Text span c="gray.2" className="dv-mono">
                                      {order.payment.status}
                                    </Text>
                                  </Text>
                                  {order.payment.refundRef ? (
                                    <Text size="xs" c="dimmed">
                                      Refund Ref:{' '}
                                      <Text span c="orange.3" className="dv-mono">
                                        {order.payment.refundRef}
                                      </Text>
                                    </Text>
                                  ) : null}
                                  <Text size="xs" c="dimmed" className="dv-tabular">
                                    Updated: {formatDateTime(order.payment.updatedAt)}
                                  </Text>
                                </Group>
                              ) : null}

                              {order.webhookEvents.length === 0 ? (
                                <Text size="xs" c="dimmed">
                                  No webhook events recorded yet.
                                </Text>
                              ) : (
                                <Table
                                  withTableBorder
                                  withColumnBorders
                                  verticalSpacing="xs"
                                  horizontalSpacing="sm"
                                >
                                  <Table.Thead>
                                    <Table.Tr>
                                      <Table.Th scope="col">Received</Table.Th>
                                      <Table.Th scope="col">Provider Event ID</Table.Th>
                                      <Table.Th scope="col">Event Type</Table.Th>
                                      <Table.Th scope="col">Result</Table.Th>
                                    </Table.Tr>
                                  </Table.Thead>
                                  <Table.Tbody>
                                    {order.webhookEvents.map((ev) => (
                                      <Table.Tr key={ev.id}>
                                        <Table.Td className="dv-tabular">
                                          {formatDateTime(ev.receivedAt)}
                                        </Table.Td>
                                        <Table.Td className="dv-mono">
                                          {ev.providerEventId}
                                        </Table.Td>
                                        <Table.Td className="dv-mono">{ev.eventType}</Table.Td>
                                        <Table.Td>
                                          <DvBadge kind="webhookResult" value={ev.result} />
                                        </Table.Td>
                                      </Table.Tr>
                                    ))}
                                  </Table.Tbody>
                                </Table>
                              )}
                            </Stack>
                          </Table.Td>
                        </Table.Tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </DvCard>
      ) : null}

      {data && (data.total > PAGE_SIZE || page > 1) ? (
        <Center pt="sm">
          <Pagination
            total={Math.max(totalPages, 1)}
            value={page}
            color="gold"
            onChange={(nextPage) => updateParams((sp) => sp.set('page', String(nextPage)), false)}
          />
        </Center>
      ) : null}
    </Stack>
  );
}
