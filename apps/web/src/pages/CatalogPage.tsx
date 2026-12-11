import {
  Center,
  Group,
  Loader,
  MultiSelect,
  Pagination,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { CatalogSort, Category, DropState, type OfferSummaryDto } from '@dropvault/shared';
import { useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { OfferCatalogParams } from '../api/client.js';
import { queryKeys, useGamesQuery, useOffersQuery } from '../api/queries.js';
import { DateTimeRangeFilter, type DateTimeRangeValue } from '../components/DateTimeRangeFilter.js';
import {
  DvAlert,
  DvBadge,
  DvButton,
  DvCard,
  DvCountdown,
  DvStockMeter,
  formatCategory,
  formatDateTime,
  formatPrice,
} from '../components/ui/index.js';

const CATEGORY_OPTIONS = Object.values(Category).map((cat) => ({
  value: cat,
  label: formatCategory(cat),
}));

const STATE_OPTIONS = [
  { value: DropState.LIVE, label: 'Live' },
  { value: DropState.UPCOMING, label: 'Upcoming' },
  { value: DropState.SOLD_OUT, label: 'Sold Out' },
  { value: DropState.ENDED, label: 'Ended' },
];

const SORT_OPTIONS = [
  { value: CatalogSort.OPENS_AT_ASC, label: 'Opens soonest' },
  { value: CatalogSort.OPENS_AT_DESC, label: 'Opens latest' },
  { value: CatalogSort.PRICE_ASC, label: 'Price: low to high' },
  { value: CatalogSort.PRICE_DESC, label: 'Price: high to low' },
];

function parseListParam(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseDollarsToCents(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return undefined;
  return Math.round(num * 100);
}

const VALID_CATEGORIES = new Set<string>(Object.values(Category));
const VALID_STATES = new Set<string>(Object.values(DropState));
const VALID_SORTS = new Set<string>(Object.values(CatalogSort));

export function CatalogPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();

  const urlQ = searchParams.get('q') ?? '';
  const [searchInput, setSearchInput] = useState(urlQ);

  useEffect(() => {
    setSearchInput(urlQ);
  }, [urlQ]);

  const selectedGames = useMemo(() => parseListParam(searchParams.get('game')), [searchParams]);
  const selectedCategories = useMemo(
    () =>
      parseListParam(searchParams.get('category')).filter((v): v is Category =>
        VALID_CATEGORIES.has(v),
      ),
    [searchParams],
  );
  const selectedStates = useMemo(
    () =>
      parseListParam(searchParams.get('state')).filter((v): v is DropState => VALID_STATES.has(v)),
    [searchParams],
  );
  const minPriceStr = searchParams.get('minPrice') ?? '';
  const maxPriceStr = searchParams.get('maxPrice') ?? '';
  const opensFrom = searchParams.get('opensFrom') ?? undefined;
  const opensTo = searchParams.get('opensTo') ?? undefined;

  const rawSort = searchParams.get('sort') ?? CatalogSort.OPENS_AT_ASC;
  const sort: CatalogSort = VALID_SORTS.has(rawSort)
    ? (rawSort as CatalogSort)
    : CatalogSort.OPENS_AT_ASC;

  const rawPage = Number.parseInt(searchParams.get('page') ?? '1', 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;

  const minPriceCents = parseDollarsToCents(minPriceStr);
  const maxPriceCents = parseDollarsToCents(maxPriceStr);
  const minPriceInvalid = minPriceStr.trim() !== '' && minPriceCents === undefined;
  const maxPriceInvalid = maxPriceStr.trim() !== '' && maxPriceCents === undefined;
  const priceRangeError =
    minPriceInvalid || maxPriceInvalid
      ? 'Prices must be valid non-negative numbers.'
      : minPriceCents !== undefined && maxPriceCents !== undefined && minPriceCents > maxPriceCents
        ? 'Min price must be less than or equal to max price.'
        : null;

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

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === urlQ.trim()) return;
    const handle = window.setTimeout(() => {
      updateParams((sp) => {
        if (trimmed) {
          sp.set('q', trimmed);
        } else {
          sp.delete('q');
        }
      });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [searchInput, urlQ, updateParams]);

  const filters: OfferCatalogParams = useMemo(
    () => ({
      ...(urlQ ? { q: urlQ } : {}),
      ...(selectedGames.length > 0 ? { game: selectedGames } : {}),
      ...(selectedCategories.length > 0 ? { category: selectedCategories } : {}),
      ...(selectedStates.length > 0 ? { state: selectedStates } : {}),
      ...(!priceRangeError && minPriceCents !== undefined ? { minPriceCents } : {}),
      ...(!priceRangeError && maxPriceCents !== undefined ? { maxPriceCents } : {}),
      ...(opensFrom ? { opensFrom } : {}),
      ...(opensTo ? { opensTo } : {}),
      sort,
      page,
      pageSize: 24,
    }),
    [
      urlQ,
      selectedGames,
      selectedCategories,
      selectedStates,
      priceRangeError,
      minPriceCents,
      maxPriceCents,
      opensFrom,
      opensTo,
      sort,
      page,
    ],
  );

  const gamesQuery = useGamesQuery();
  const offersQuery = useOffersQuery(filters);

  const gameOptions = useMemo(
    () =>
      (gamesQuery.data?.games ?? []).map((g) => ({
        value: g.slug,
        label: g.name,
      })),
    [gamesQuery.data],
  );

  const activeFilterCount =
    (urlQ ? 1 : 0) +
    (selectedGames.length > 0 ? 1 : 0) +
    (selectedCategories.length > 0 ? 1 : 0) +
    (selectedStates.length > 0 ? 1 : 0) +
    (minPriceStr ? 1 : 0) +
    (maxPriceStr ? 1 : 0) +
    (opensFrom || opensTo ? 1 : 0);

  const handleReset = () => {
    setSearchInput('');
    setSearchParams({}, { replace: true });
  };

  const handleDateRangeChange = (range: DateTimeRangeValue) => {
    updateParams((sp) => {
      if (range.from) sp.set('opensFrom', range.from);
      else sp.delete('opensFrom');
      if (range.to) sp.set('opensTo', range.to);
      else sp.delete('opensTo');
    });
  };

  const data = offersQuery.data;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const startIdx = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const endIdx = data ? Math.min(data.total, data.page * data.pageSize) : 0;

  return (
    <Stack gap="lg">
      <Stack gap={4}>
        <Title order={1} size="h2" c="white">
          Limited Drops
        </Title>
        <Text size="sm" c="dimmed">
          Server-verified inventory for pooled and numbered in-game editions.
        </Text>
      </Stack>

      <DvCard>
        <Stack gap="md">
          <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm">
            <TextInput
              label="Search"
              placeholder="Search drops or games..."
              leftSection={<Search size={15} />}
              value={searchInput}
              onChange={(e) => setSearchInput(e.currentTarget.value)}
            />

            <MultiSelect
              label="Game"
              placeholder="All games"
              data={gameOptions}
              value={selectedGames}
              searchable
              clearable
              onChange={(vals) =>
                updateParams((sp) => {
                  if (vals.length > 0) sp.set('game', vals.join(','));
                  else sp.delete('game');
                })
              }
            />

            <MultiSelect
              label="Category"
              placeholder="All categories"
              data={CATEGORY_OPTIONS}
              value={selectedCategories}
              clearable
              onChange={(vals) =>
                updateParams((sp) => {
                  if (vals.length > 0) sp.set('category', vals.join(','));
                  else sp.delete('category');
                })
              }
            />

            <MultiSelect
              label="State"
              placeholder="All states"
              data={STATE_OPTIONS}
              value={selectedStates}
              clearable
              onChange={(vals) =>
                updateParams((sp) => {
                  if (vals.length > 0) sp.set('state', vals.join(','));
                  else sp.delete('state');
                })
              }
            />
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm" style={{ alignItems: 'end' }}>
            <Group gap="xs" grow>
              <TextInput
                label="Min price ($)"
                placeholder="0"
                inputMode="decimal"
                value={minPriceStr}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  updateParams((sp) => {
                    if (val.trim()) sp.set('minPrice', val);
                    else sp.delete('minPrice');
                  });
                }}
              />
              <TextInput
                label="Max price ($)"
                placeholder="Any"
                inputMode="decimal"
                value={maxPriceStr}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  updateParams((sp) => {
                    if (val.trim()) sp.set('maxPrice', val);
                    else sp.delete('maxPrice');
                  });
                }}
              />
            </Group>

            <DateTimeRangeFilter
              label="Opening time"
              value={{ from: opensFrom, to: opensTo }}
              onChange={handleDateRangeChange}
            />

            <Select
              label="Sort by"
              data={SORT_OPTIONS}
              value={sort}
              allowDeselect={false}
              onChange={(val) => {
                if (!val) return;
                updateParams((sp) => sp.set('sort', val));
              }}
            />

            <Group justify="flex-end">
              <DvButton
                dvVariant="ghost"
                leftSection={<RotateCcw size={14} />}
                disabled={activeFilterCount === 0 && sort === CatalogSort.OPENS_AT_ASC}
                onClick={handleReset}
              >
                Reset filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
              </DvButton>
            </Group>
          </SimpleGrid>

          {priceRangeError ? (
            <Text size="xs" c="red.4" role="alert">
              {priceRangeError}
            </Text>
          ) : null}
        </Stack>
      </DvCard>

      {offersQuery.isError ? <DvAlert error={offersQuery.error} /> : null}

      <Group justify="space-between" align="center">
        <Text size="sm" c="dimmed" className="dv-tabular">
          {data
            ? data.total === 0
              ? '0 drops found'
              : data.items.length === 0
                ? `Showing 0 of ${data.total} drops`
                : `Showing ${startIdx}–${endIdx} of ${data.total} drops`
            : 'Loading drops…'}
        </Text>
        {offersQuery.isFetching ? <Loader size="xs" color="gold" /> : null}
      </Group>

      {offersQuery.isLoading ? (
        <Center py="xl">
          <Loader color="gold" />
        </Center>
      ) : data && data.items.length === 0 ? (
        <DvCard>
          <Stack align="center" gap="sm" py="lg">
            <Text fw={600} c="white">
              {page > 1 && data.total > 0
                ? 'This page is out of range'
                : 'No drops match these filters'}
            </Text>
            <Text size="sm" c="dimmed">
              {page > 1 && data.total > 0
                ? 'Go back to page 1 to view matching drops.'
                : 'Try widening your search, price range, or opening-time window.'}
            </Text>
            <Group gap="xs">
              {page > 1 && data.total > 0 ? (
                <DvButton
                  type="button"
                  dvVariant="secondary"
                  onClick={() => updateParams(() => {}, true)}
                >
                  Go to page 1
                </DvButton>
              ) : null}
              <DvButton dvVariant="secondary" onClick={handleReset}>
                Reset all filters
              </DvButton>
            </Group>
          </Stack>
        </DvCard>
      ) : data ? (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
          {data.items.map((offer) => (
            <OfferCard
              key={offer.id}
              offer={offer}
              serverTime={data.serverTime}
              onUpcomingElapsed={() => {
                void qc.invalidateQueries({ queryKey: queryKeys.offersRoot });
              }}
            />
          ))}
        </SimpleGrid>
      ) : null}

      {data && totalPages > 1 ? (
        <Center pt="sm">
          <Pagination
            total={totalPages}
            value={page}
            color="gold"
            onChange={(nextPage) => updateParams((sp) => sp.set('page', String(nextPage)), false)}
          />
        </Center>
      ) : null}
    </Stack>
  );
}

function OfferCard({
  offer,
  serverTime,
  onUpcomingElapsed,
}: {
  offer: OfferSummaryDto;
  serverTime: string;
  onUpcomingElapsed: () => void;
}) {
  return (
    <DvCard
      component={Link}
      to={`/offers/${offer.id}`}
      interactive
      style={{ textDecoration: 'none', color: 'inherit', display: 'flex', flexDirection: 'column' }}
    >
      <Stack gap="sm" style={{ flex: 1, justifyContent: 'space-between' }}>
        <Stack gap="xs">
          <Group justify="space-between" gap="xs" wrap="nowrap">
            <Text size="xs" fw={600} c="gold.3" truncate>
              {offer.gameName}
            </Text>
            <DvBadge kind="dropState" value={offer.dropState} />
          </Group>

          <Title order={3} size="h4" c="white" lineClamp={2}>
            {offer.title}
          </Title>

          <Group gap={6}>
            <DvBadge kind="custom" color="gray" label={formatCategory(offer.category)} />
            <DvBadge kind="stockType" value={offer.stockType} />
          </Group>
        </Stack>

        <Stack gap="xs" pt="xs">
          <Group justify="space-between" align="baseline">
            <Text size="xl" fw={800} c="white" className="dv-tabular dv-mono">
              {formatPrice(offer.priceCents)}
            </Text>
            {offer.dropState === 'upcoming' ? (
              <Text size="xs" c="gold.3">
                Opens in{' '}
                <DvCountdown
                  targetIso={offer.opensAt}
                  serverTimeIso={serverTime}
                  elapsedLabel="now"
                  onElapsed={onUpcomingElapsed}
                />
              </Text>
            ) : (
              <Text size="xs" c="dimmed" className="dv-tabular">
                Limit {offer.perPlayerLimit}/player
              </Text>
            )}
          </Group>

          <DvStockMeter
            total={offer.totalStock}
            available={offer.availableCount}
            reserved={offer.reservedCount}
            sold={offer.soldCount}
            compact
          />

          <Text size="xs" c="dimmed" className="dv-tabular">
            Window: {formatDateTime(offer.opensAt)} – {formatDateTime(offer.endsAt)}
          </Text>
        </Stack>
      </Stack>
    </DvCard>
  );
}
