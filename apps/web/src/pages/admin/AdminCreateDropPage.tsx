import {
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { Category, CreateOfferRequest, StockType } from '@dropvault/shared';
import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCreateAdminOfferMutation, useGamesQuery } from '../../api/queries.js';
import {
  DateTimeRangeFilter,
  type DateTimeRangeValue,
} from '../../components/DateTimeRangeFilter.js';
import { DvAlert, DvButton, DvCard, formatCategory } from '../../components/ui/index.js';

const CATEGORY_OPTIONS = Object.values(Category).map((cat) => ({
  value: cat,
  label: formatCategory(cat),
}));

interface FormFieldErrors {
  gameId?: string;
  title?: string;
  description?: string;
  category?: string;
  stockType?: string;
  totalStock?: string;
  perPlayerLimit?: string;
  priceCents?: string;
  window?: string;
}

export function AdminCreateDropPage() {
  const navigate = useNavigate();
  const gamesQuery = useGamesQuery();
  const createMutation = useCreateAdminOfferMutation();

  const [gameId, setGameId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<Category>(Category.BUNDLE);
  const [stockType, setStockType] = useState<StockType>(StockType.POOLED);
  const [totalStock, setTotalStock] = useState<string | number>(50);
  const [perPlayerLimit, setPerPlayerLimit] = useState<string | number>(2);
  const [priceDollars, setPriceDollars] = useState<string | number>(19.99);
  const [opensAt, setOpensAt] = useState<string | undefined>(undefined);
  const [endsAt, setEndsAt] = useState<string | undefined>(undefined);

  const [fieldErrors, setFieldErrors] = useState<FormFieldErrors>({});
  const [hasValidationErrors, setHasValidationErrors] = useState(false);

  const gameOptions = useMemo(
    () =>
      (gamesQuery.data?.games ?? []).map((g) => ({
        value: g.id,
        label: g.name,
      })),
    [gamesQuery.data],
  );

  const applyWindowPreset = (startOffsetMs: number, endOffsetMs: number) => {
    const now = Date.now();
    setOpensAt(new Date(now + startOffsetMs).toISOString());
    setEndsAt(new Date(now + endOffsetMs).toISOString());
    setFieldErrors((prev) => ({ ...prev, window: undefined }));
    setHasValidationErrors(false);
  };

  const handleWindowChange = (next: DateTimeRangeValue) => {
    setOpensAt(next.from);
    setEndsAt(next.to);
    setFieldErrors((prev) => ({ ...prev, window: undefined }));
    setHasValidationErrors(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    const errors: FormFieldErrors = {};
    const messages: string[] = [];

    if (!gameId) {
      errors.gameId = 'Please select a game.';
      messages.push(errors.gameId);
    }

    if (!opensAt || !endsAt) {
      errors.window = 'Select both opening and closing times for the drop window.';
      messages.push(errors.window);
    }

    const numericStock = typeof totalStock === 'number' ? totalStock : Number(totalStock);
    const numericLimit =
      typeof perPlayerLimit === 'number' ? perPlayerLimit : Number(perPlayerLimit);
    const numericDollars = typeof priceDollars === 'number' ? priceDollars : Number(priceDollars);
    const priceCents = Number.isFinite(numericDollars) ? Math.round(numericDollars * 100) : 0;

    const candidate = {
      gameId: gameId ?? '',
      title,
      description,
      category,
      priceCents,
      stockType,
      totalStock: Number.isFinite(numericStock) ? numericStock : 0,
      perPlayerLimit: Number.isFinite(numericLimit) ? numericLimit : 0,
      opensAt: opensAt ?? '',
      endsAt: endsAt ?? '',
    };

    const parsed = CreateOfferRequest.safeParse(candidate);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'gameId' && errors.gameId) continue;
        if ((key === 'opensAt' || key === 'endsAt') && errors.window) {
          if (!opensAt || !endsAt) continue;
        }

        if (key === 'gameId') errors.gameId = issue.message;
        else if (key === 'title') errors.title = issue.message;
        else if (key === 'description') errors.description = issue.message;
        else if (key === 'category') errors.category = issue.message;
        else if (key === 'stockType') errors.stockType = issue.message;
        else if (key === 'totalStock') errors.totalStock = issue.message;
        else if (key === 'perPlayerLimit') errors.perPlayerLimit = issue.message;
        else if (key === 'priceCents') errors.priceCents = issue.message;
        else if (key === 'opensAt' || key === 'endsAt') errors.window = issue.message;

        messages.push(issue.message);
      }
    }

    if (messages.length > 0 || !parsed.success) {
      setFieldErrors(errors);
      setHasValidationErrors(true);
      return;
    }

    setFieldErrors({});
    setHasValidationErrors(false);

    try {
      const created = await createMutation.mutateAsync(parsed.data);
      navigate(`/admin/stock?offerId=${encodeURIComponent(created.id)}`);
    } catch {
      // Error surfaced via createMutation.error in DvAlert
    }
  };

  return (
    <DvCard style={{ maxWidth: 820 }}>
      <form noValidate onSubmit={(e) => void handleSubmit(e)}>
        <Stack gap="lg">
          <Stack gap={4}>
            <Title order={2} size="h3" c="white">
              Create Drop
            </Title>
            <Text size="sm" c="dimmed">
              Configure offer metadata, stock model, pricing, and drop window.
            </Text>
          </Stack>

          {gamesQuery.isError ? (
            <DvAlert error={gamesQuery.error} title="Failed to load games" />
          ) : null}

          {hasValidationErrors ? (
            <DvAlert tone="error" title="Please fix the highlighted form errors">
              <Text size="sm">Review the fields marked below before creating this drop.</Text>
            </DvAlert>
          ) : null}

          {createMutation.isError ? (
            <DvAlert error={createMutation.error} title="Failed to create drop" />
          ) : null}

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <Select
              label="Game"
              placeholder={gamesQuery.isLoading ? 'Loading games…' : 'Select a game'}
              searchable
              required
              data={gameOptions}
              value={gameId}
              disabled={gamesQuery.isLoading}
              comboboxProps={{ transitionProps: { duration: 0 }, hideDetached: false }}
              error={fieldErrors.gameId}
              onChange={(val) => {
                setGameId(val);
                setFieldErrors((prev) => ({ ...prev, gameId: undefined }));
              }}
            />

            <Select
              label="Category"
              allowDeselect={false}
              required
              data={CATEGORY_OPTIONS}
              value={category}
              comboboxProps={{ transitionProps: { duration: 0 }, hideDetached: false }}
              error={fieldErrors.category}
              onChange={(val) => {
                if (val) setCategory(val as Category);
                setFieldErrors((prev) => ({ ...prev, category: undefined }));
              }}
            />
          </SimpleGrid>

          <TextInput
            label="Title"
            placeholder="e.g. Celestial Vanguard Collector Edition"
            required
            maxLength={160}
            value={title}
            error={fieldErrors.title}
            onChange={(e) => {
              setTitle(e.currentTarget.value);
              setFieldErrors((prev) => ({ ...prev, title: undefined }));
            }}
          />

          <Textarea
            label="Description"
            placeholder="Optional description displayed on the drop detail page"
            maxLength={2000}
            autosize
            minRows={3}
            value={description}
            error={fieldErrors.description}
            onChange={(e) => {
              setDescription(e.currentTarget.value);
              setFieldErrors((prev) => ({ ...prev, description: undefined }));
            }}
          />

          <Stack gap={6}>
            <Text size="sm" fw={500} c="#cbd5e1">
              Stock type
            </Text>
            <SegmentedControl
              value={stockType}
              onChange={(val) => {
                setStockType(val as StockType);
                setFieldErrors((prev) => ({
                  ...prev,
                  totalStock: undefined,
                  stockType: undefined,
                }));
              }}
              data={[
                { value: StockType.POOLED, label: 'Pooled' },
                { value: StockType.NUMBERED, label: 'Numbered' },
              ]}
            />
            <Text size="xs" c="dimmed">
              Numbered stock pre-generates serials #1..#N (max 10,000); pooled stock supports up to
              100,000.
            </Text>
          </Stack>

          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
            <NumberInput
              label="Total stock"
              min={1}
              max={stockType === StockType.NUMBERED ? 10_000 : 100_000}
              allowDecimal={false}
              clampBehavior="none"
              required
              value={totalStock}
              error={fieldErrors.totalStock}
              onChange={(val) => {
                setTotalStock(val);
                setFieldErrors((prev) => ({ ...prev, totalStock: undefined }));
              }}
            />

            <NumberInput
              label="Per-player limit"
              min={1}
              max={100_000}
              allowDecimal={false}
              clampBehavior="none"
              required
              value={perPlayerLimit}
              error={fieldErrors.perPlayerLimit}
              onChange={(val) => {
                setPerPlayerLimit(val);
                setFieldErrors((prev) => ({ ...prev, perPlayerLimit: undefined }));
              }}
            />

            <NumberInput
              label="Price (USD)"
              prefix="$"
              decimalScale={2}
              min={0.01}
              max={100_000}
              clampBehavior="none"
              required
              value={priceDollars}
              error={fieldErrors.priceCents}
              onChange={(val) => {
                setPriceDollars(val);
                setFieldErrors((prev) => ({ ...prev, priceCents: undefined }));
              }}
            />
          </SimpleGrid>

          <Stack gap="xs">
            <Group gap="xs" wrap="wrap" align="center">
              <Text size="xs" c="dimmed">
                Quick fill window:
              </Text>
              <DvButton
                type="button"
                size="xs"
                dvVariant="secondary"
                onClick={() => applyWindowPreset(-60_000, 24 * 3_600_000)}
              >
                Live now · 24h
              </DvButton>
              <DvButton
                type="button"
                size="xs"
                dvVariant="secondary"
                onClick={() => applyWindowPreset(5 * 60_000, (2 * 60 + 5) * 60_000)}
              >
                Opens in 5m · 2h
              </DvButton>
              <DvButton
                type="button"
                size="xs"
                dvVariant="secondary"
                onClick={() => applyWindowPreset(60 * 60_000, 25 * 60 * 60_000)}
              >
                Opens in 1h · 24h
              </DvButton>
            </Group>

            <DateTimeRangeFilter
              label="Drop window (opens → ends)"
              dialogLabel="Drop window range"
              emptyLabel="Select opening and closing times"
              value={{ from: opensAt, to: endsAt }}
              onChange={handleWindowChange}
            />

            {fieldErrors.window ? (
              <Text size="xs" c="red.4" role="alert">
                {fieldErrors.window}
              </Text>
            ) : null}
          </Stack>

          <Group justify="flex-end">
            <DvButton
              type="submit"
              size="md"
              dvVariant="primary"
              loading={createMutation.isPending}
              disabled={createMutation.isPending}
            >
              {createMutation.isPending ? 'Creating drop…' : 'Create drop'}
            </DvButton>
          </Group>
        </Stack>
      </form>
    </DvCard>
  );
}
