import {
  Center,
  Divider,
  Grid,
  Group,
  Loader,
  Pagination,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { CatalogSort, DropState } from '@dropvault/shared';
import { ExternalLink, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAdminOfferStockQuery, useOfferQuery, useOffersQuery } from '../../api/queries.js';
import {
  DvAlert,
  DvBadge,
  DvButton,
  DvCard,
  DvStockMeter,
  formatCategory,
  formatDateTime,
} from '../../components/ui/index.js';

const STATE_FILTER_OPTIONS = [
  { value: 'all', label: 'All states' },
  { value: DropState.LIVE, label: 'Live' },
  { value: DropState.UPCOMING, label: 'Upcoming' },
  { value: DropState.SOLD_OUT, label: 'Sold Out' },
  { value: DropState.ENDED, label: 'Ended' },
];

export function AdminLiveStockPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const selectedOfferId = searchParams.get('offerId') ?? null;

  const [searchInput, setSearchInput] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [stateFilter, setStateFilter] = useState<string>('all');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQ) return;
    const handle = window.setTimeout(() => {
      setDebouncedQ(trimmed);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(handle);
  }, [searchInput, debouncedQ]);

  const offerFilters = useMemo(
    () => ({
      ...(debouncedQ ? { q: debouncedQ } : {}),
      ...(stateFilter !== 'all' ? { state: [stateFilter as DropState] } : {}),
      sort: CatalogSort.OPENS_AT_DESC,
      page,
      pageSize: 12,
    }),
    [debouncedQ, stateFilter, page],
  );

  const offersQuery = useOffersQuery(offerFilters);

  const selectOffer = useCallback(
    (offerId: string, replace = false) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('offerId', offerId);
          return next;
        },
        { replace },
      );
    },
    [setSearchParams],
  );

  useEffect(() => {
    if (!selectedOfferId && offersQuery.data && offersQuery.data.items.length > 0) {
      selectOffer(offersQuery.data.items[0]!.id, true);
    }
  }, [selectedOfferId, offersQuery.data, selectOffer]);

  const selectedInList = useMemo(
    () => offersQuery.data?.items.find((o) => o.id === selectedOfferId) ?? null,
    [offersQuery.data, selectedOfferId],
  );

  const shouldFetchFallback = Boolean(selectedOfferId) && !offersQuery.isLoading && !selectedInList;
  const fallbackOfferQuery = useOfferQuery(shouldFetchFallback ? selectedOfferId! : undefined, {
    refetchInterval: false,
  });
  const selectedOffer = selectedInList ?? fallbackOfferQuery.data?.offer ?? null;

  const stockQuery = useAdminOfferStockQuery(selectedOfferId);
  const stock = stockQuery.data;

  const totalPages = offersQuery.data
    ? Math.max(1, Math.ceil(offersQuery.data.total / offersQuery.data.pageSize))
    : 1;

  return (
    <Grid gutter="lg">
      <Grid.Col span={{ base: 12, lg: 5 }}>
        <DvCard>
          <Stack gap="md">
            <Stack gap={2}>
              <Title order={2} size="h4" c="white">
                Drops
              </Title>
              <Text size="xs" c="dimmed">
                Select a drop to monitor live inventory and DB invariant reconciliation.
              </Text>
            </Stack>

            <Group gap="xs" grow>
              <TextInput
                aria-label="Search drops"
                placeholder="Search drops..."
                leftSection={<Search size={14} />}
                value={searchInput}
                onChange={(e) => setSearchInput(e.currentTarget.value)}
              />
              <Select
                aria-label="Drop state"
                data={STATE_FILTER_OPTIONS}
                value={stateFilter}
                allowDeselect={false}
                comboboxProps={{ transitionProps: { duration: 0 }, hideDetached: false }}
                onChange={(val) => {
                  setStateFilter(val ?? 'all');
                  setPage(1);
                }}
              />
            </Group>

            {offersQuery.isError ? <DvAlert error={offersQuery.error} /> : null}

            {offersQuery.isLoading ? (
              <Center py="lg">
                <Loader size="sm" color="gold" />
              </Center>
            ) : offersQuery.data && offersQuery.data.items.length === 0 ? (
              <Text size="sm" c="dimmed" py="md" ta="center">
                No drops match the current filter.
              </Text>
            ) : (
              <Stack gap="xs">
                {(offersQuery.data?.items ?? []).map((offer) => {
                  const isSelected = offer.id === selectedOfferId;
                  return (
                    <button
                      key={offer.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => selectOffer(offer.id)}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '10px 12px',
                        borderRadius: 8,
                        border: isSelected ? '1px solid #fbbf24' : '1px solid #1e293b',
                        backgroundColor: isSelected ? 'rgba(251, 191, 36, 0.08)' : '#0f172a',
                        color: 'inherit',
                        cursor: 'pointer',
                      }}
                    >
                      <Stack gap={6}>
                        <Group justify="space-between" gap="xs" wrap="nowrap">
                          <Text size="sm" fw={600} c="white" truncate>
                            {offer.title}
                          </Text>
                          <Text size="xs" fw={700} c="cyan.3" className="dv-tabular dv-mono">
                            {offer.availableCount} / {offer.totalStock}
                          </Text>
                        </Group>
                        <Group justify="space-between" gap="xs" wrap="wrap">
                          <Text size="xs" c="gold.3" truncate>
                            {offer.gameName}
                          </Text>
                          <Group gap={6}>
                            <DvBadge kind="stockType" value={offer.stockType} />
                            <DvBadge kind="dropState" value={offer.dropState} />
                          </Group>
                        </Group>
                      </Stack>
                    </button>
                  );
                })}
              </Stack>
            )}

            {totalPages > 1 ? (
              <Center>
                <Pagination
                  size="sm"
                  color="gold"
                  total={totalPages}
                  value={page}
                  onChange={setPage}
                />
              </Center>
            ) : null}
          </Stack>
        </DvCard>
      </Grid.Col>

      <Grid.Col span={{ base: 12, lg: 7 }}>
        <DvCard>
          {!selectedOfferId ? (
            <Center py="xl">
              <Text size="sm" c="dimmed">
                Select a drop from the list to inspect live stock.
              </Text>
            </Center>
          ) : stockQuery.isLoading ? (
            <Center py="xl">
              <Loader color="gold" />
            </Center>
          ) : stockQuery.isError ? (
            <Stack gap="md">
              <DvAlert error={stockQuery.error} title="Unable to load live stock" />
              <Group>
                <DvButton
                  size="xs"
                  dvVariant="secondary"
                  leftSection={<RefreshCw size={14} />}
                  onClick={() => void stockQuery.refetch()}
                >
                  Retry
                </DvButton>
              </Group>
            </Stack>
          ) : stock ? (
            <Stack gap="md">
              <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
                <Stack gap={4}>
                  <Group gap="xs" wrap="wrap">
                    {selectedOffer ? (
                      <Text size="sm" fw={700} c="gold.3">
                        {selectedOffer.gameName}
                      </Text>
                    ) : null}
                    {selectedOffer ? (
                      <DvBadge
                        kind="custom"
                        color="gray"
                        label={formatCategory(selectedOffer.category)}
                      />
                    ) : null}
                    <DvBadge kind="stockType" value={stock.stockType} />
                    <DvBadge kind="dropState" value={stock.dropState} />
                  </Group>
                  <Title order={2} size="h3" c="white">
                    {selectedOffer?.title ?? `Offer ${stock.offerId}`}
                  </Title>
                  {selectedOffer ? (
                    <Text size="xs" c="dimmed" className="dv-tabular">
                      Window: {formatDateTime(selectedOffer.opensAt)} →{' '}
                      {formatDateTime(selectedOffer.endsAt)}
                    </Text>
                  ) : null}
                </Stack>

                <Group gap="xs" wrap="wrap">
                  <DvButton
                    component={Link}
                    to={`/admin/orders?offerId=${encodeURIComponent(selectedOfferId)}`}
                    size="xs"
                    dvVariant="secondary"
                  >
                    Inspect orders
                  </DvButton>
                  <DvButton
                    component={Link}
                    to={`/offers/${encodeURIComponent(selectedOfferId)}`}
                    size="xs"
                    dvVariant="ghost"
                    rightSection={<ExternalLink size={13} />}
                  >
                    View in storefront
                  </DvButton>
                </Group>
              </Group>

              <Divider color="#1e293b" />

              <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
                <KpiCell label="Total" value={stock.total} color="white" />
                <KpiCell label="Available" value={stock.available} color="cyan.3" />
                <KpiCell label="Reserved" value={stock.reserved} color="gold.3" />
                <KpiCell label="Sold" value={stock.sold} color="teal.3" />
              </SimpleGrid>

              <DvStockMeter
                total={stock.total}
                available={stock.available}
                reserved={stock.reserved}
                sold={stock.sold}
              />

              <Divider color="#1e293b" />

              {stock.reconcile.ok ? (
                <Stack
                  gap={6}
                  p="sm"
                  style={{
                    borderRadius: 8,
                    border: '1px solid rgba(45, 212, 191, 0.35)',
                    backgroundColor: 'rgba(13, 148, 136, 0.08)',
                  }}
                >
                  <Group justify="space-between" wrap="wrap" gap="xs">
                    <DvBadge kind="custom" color="teal" label="Reconciled" />
                    <Text size="xs" c="dimmed" className="dv-tabular">
                      Last snapshot: {formatDateTime(stock.serverTime)}
                    </Text>
                  </Group>
                  <Text size="xs" c="gray.2">
                    Stock counters match orders, player usage, and unit rows in a single DB
                    snapshot.
                  </Text>
                </Stack>
              ) : (
                <DvAlert tone="error" title="Inventory drift detected">
                  <Stack gap={4}>
                    {stock.reconcile.diffs.map((diff, idx) => (
                      <Text key={`${idx}-${diff}`} size="xs" className="dv-mono">
                        {diff}
                      </Text>
                    ))}
                  </Stack>
                </DvAlert>
              )}

              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Text size="xs" c="dimmed">
                  Live polling every 2s
                </Text>
                <DvButton
                  size="xs"
                  dvVariant="secondary"
                  leftSection={<RefreshCw size={14} />}
                  loading={stockQuery.isFetching}
                  onClick={() => void stockQuery.refetch()}
                >
                  Refresh now
                </DvButton>
              </Group>
            </Stack>
          ) : null}
        </DvCard>
      </Grid.Col>
    </Grid>
  );
}

function KpiCell({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <Stack
      gap={2}
      p="sm"
      style={{
        borderRadius: 8,
        border: '1px solid #1e293b',
        backgroundColor: '#0f172a',
      }}
    >
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="xl" fw={800} c={color} className="dv-tabular dv-mono">
        {value}
      </Text>
    </Stack>
  );
}
