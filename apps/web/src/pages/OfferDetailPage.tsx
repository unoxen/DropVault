import {
  Anchor,
  Center,
  Checkbox,
  Divider,
  Grid,
  Group,
  Loader,
  NumberInput,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { StockType } from '@dropvault/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Gift, ShieldCheck, Timer } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { queryKeys, useMeQuery, useOfferQuery, useReserveMutation } from '../api/queries.js';
import { SerialPicker } from '../components/SerialPicker.js';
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

type NumberedMode = 'pick' | 'any';

export function OfferDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const meQuery = useMeQuery();
  const offerQuery = useOfferQuery(id);
  const reserveMutation = useReserveMutation(id ?? '');

  const [numberedMode, setNumberedMode] = useState<NumberedMode>('pick');
  const [quantity, setQuantity] = useState<number>(1);
  const [selectedSerials, setSelectedSerials] = useState<number[]>([]);
  const [isGift, setIsGift] = useState(false);
  const [recipientUsername, setRecipientUsername] = useState('');
  const [staleSelectionNote, setStaleSelectionNote] = useState<string | null>(null);
  const [quantityAdjustedNote, setQuantityAdjustedNote] = useState<string | null>(null);

  const attemptKeyRef = useRef<string>(crypto.randomUUID());
  const selectionSignature = useMemo(
    () =>
      JSON.stringify({
        id,
        numberedMode,
        quantity,
        selectedSerials,
        isGift,
        recipientUsername: recipientUsername.trim(),
      }),
    [id, numberedMode, quantity, selectedSerials, isGift, recipientUsername],
  );

  useEffect(() => {
    setSelectedSerials([]);
    setQuantity(1);
    setIsGift(false);
    setRecipientUsername('');
    setStaleSelectionNote(null);
    setQuantityAdjustedNote(null);
  }, [id]);

  const prevSignatureRef = useRef<string>(selectionSignature);
  useEffect(() => {
    if (prevSignatureRef.current !== selectionSignature) {
      prevSignatureRef.current = selectionSignature;
      attemptKeyRef.current = crypto.randomUUID();
    }
  }, [selectionSignature]);

  const data = offerQuery.data;
  const offer = data?.offer;
  const myUsage = data?.myUsage ?? null;
  const selfRemaining = offer ? (myUsage ? myUsage.remainingLimit : offer.perPlayerLimit) : 0;
  const maxAllowed = offer
    ? Math.max(
        0,
        Math.min(offer.availableCount, isGift ? offer.perPlayerLimit : selfRemaining, 100),
      )
    : 0;

  // Prune unavailable serials and re-clamp quantity/selectedSerials when maxAllowed shrinks
  useEffect(() => {
    if (!data || !offer) return;

    if (maxAllowed >= 1 && quantity > maxAllowed) {
      setQuantity(maxAllowed);
      setQuantityAdjustedNote(
        `Quantity adjusted to ${maxAllowed} to fit remaining stock and limit.`,
      );
    }

    if (offer.stockType === StockType.NUMBERED) {
      const availableSet = new Set(
        data.units.filter((u) => u.state === 'available').map((u) => u.serial),
      );
      const availableSelected = selectedSerials.filter((s) => availableSet.has(s));
      const removedUnavailable = availableSelected.length !== selectedSerials.length;
      const clamped =
        availableSelected.length > maxAllowed
          ? availableSelected.slice(0, maxAllowed)
          : availableSelected;
      const trimmedForLimit = clamped.length !== availableSelected.length;

      if (removedUnavailable || trimmedForLimit) {
        setSelectedSerials(clamped);
        if (removedUnavailable && trimmedForLimit) {
          setStaleSelectionNote(
            'Some selected serials were claimed and your selection was adjusted to fit remaining stock/limit.',
          );
        } else if (removedUnavailable) {
          setStaleSelectionNote(
            'One or more selected serials were just claimed and removed from your selection.',
          );
        } else {
          setStaleSelectionNote(
            maxAllowed === 0
              ? 'Selection cleared to fit remaining stock/limit.'
              : `Selection adjusted to ${maxAllowed} serial(s) to fit remaining stock/limit.`,
          );
        }
      }
    }
  }, [data, offer, maxAllowed, quantity, selectedSerials]);

  if (offerQuery.isLoading) {
    return (
      <Center py="xl">
        <Loader color="gold" />
      </Center>
    );
  }

  if (offerQuery.isError || !data || !offer) {
    return (
      <Stack gap="md">
        <Anchor component={Link} to="/" c="gold.3" size="sm">
          ← Back to drops
        </Anchor>
        <DvAlert error={offerQuery.error} title="Unable to load offer" />
      </Stack>
    );
  }

  const user = meQuery.data ?? null;

  const effectiveQuantity =
    offer.stockType === StockType.NUMBERED && numberedMode === 'pick'
      ? selectedSerials.length
      : quantity;

  const canSubmit =
    Boolean(user) &&
    offer.dropState === 'live' &&
    !reserveMutation.isPending &&
    effectiveQuantity >= 1 &&
    effectiveQuantity <= maxAllowed &&
    (!isGift || recipientUsername.trim().length > 0);

  const handleReserve = async () => {
    if (!canSubmit) return;

    const body =
      offer.stockType === StockType.NUMBERED && numberedMode === 'pick'
        ? {
            serials: selectedSerials,
            ...(isGift ? { recipientUsername: recipientUsername.trim() } : {}),
          }
        : {
            quantity,
            ...(isGift ? { recipientUsername: recipientUsername.trim() } : {}),
          };

    try {
      const res = await reserveMutation.mutateAsync({
        body,
        idempotencyKey: attemptKeyRef.current,
      });
      attemptKeyRef.current = crypto.randomUUID();
      navigate(`/orders/${res.orderId}`);
    } catch {
      void qc.invalidateQueries({ queryKey: queryKeys.offer(offer.id) });
    }
  };

  return (
    <Stack gap="lg">
      <Group justify="space-between" wrap="wrap">
        <Anchor
          component={Link}
          to="/"
          c="gold.3"
          size="sm"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <ArrowLeft size={15} />
          Back to drops
        </Anchor>
        <Text size="xs" c="dimmed">
          Live stock sync every 2s
        </Text>
      </Group>

      <Grid gutter="lg">
        {/* Left column: Offer summary + SerialPicker */}
        <Grid.Col span={{ base: 12, lg: 7 }}>
          <Stack gap="md">
            <DvCard>
              <Stack gap="md">
                <Group justify="space-between" wrap="wrap" gap="xs">
                  <Group gap="xs">
                    <Text size="sm" fw={700} c="gold.3">
                      {offer.gameName}
                    </Text>
                    <DvBadge kind="custom" color="gray" label={formatCategory(offer.category)} />
                    <DvBadge kind="stockType" value={offer.stockType} />
                  </Group>
                  <DvBadge kind="dropState" value={offer.dropState} />
                </Group>

                <Title order={1} size="h2" c="white">
                  {offer.title}
                </Title>

                {offer.description ? (
                  <Text size="sm" c="gray.3" style={{ lineHeight: 1.6 }}>
                    {offer.description}
                  </Text>
                ) : null}

                <Divider color="#1e293b" />

                <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
                  <Stack gap={2}>
                    <Text size="xs" c="dimmed">
                      Price per unit
                    </Text>
                    <Text size="lg" fw={800} c="white" className="dv-tabular dv-mono">
                      {formatPrice(offer.priceCents)}
                    </Text>
                  </Stack>
                  <Stack gap={2}>
                    <Text size="xs" c="dimmed">
                      Per-player limit
                    </Text>
                    <Text size="lg" fw={700} c="white" className="dv-tabular">
                      {offer.perPlayerLimit}
                    </Text>
                  </Stack>
                  <Stack gap={2}>
                    <Text size="xs" c="dimmed">
                      Opens
                    </Text>
                    <Text size="sm" c="gray.2" className="dv-tabular">
                      {formatDateTime(offer.opensAt)}
                    </Text>
                  </Stack>
                  <Stack gap={2}>
                    <Text size="xs" c="dimmed">
                      Ends
                    </Text>
                    <Text size="sm" c="gray.2" className="dv-tabular">
                      {formatDateTime(offer.endsAt)}
                    </Text>
                  </Stack>
                </SimpleGrid>

                <DvStockMeter
                  total={offer.totalStock}
                  available={offer.availableCount}
                  reserved={offer.reservedCount}
                  sold={offer.soldCount}
                />
              </Stack>
            </DvCard>

            {offer.stockType === StockType.NUMBERED ? (
              <DvCard>
                <Stack gap="md">
                  <Group justify="space-between" wrap="wrap">
                    <Stack gap={2}>
                      <Title order={3} size="h4" c="white">
                        Numbered Editions
                      </Title>
                      <Text size="xs" c="dimmed">
                        Use arrow keys, Home/End, PageUp/PageDown, and Enter/Space to pick serials.
                      </Text>
                    </Stack>
                    {offer.dropState === 'live' ? (
                      <SegmentedControl
                        size="xs"
                        value={numberedMode}
                        onChange={(val) => setNumberedMode(val as NumberedMode)}
                        data={[
                          { value: 'pick', label: 'Pick serial(s)' },
                          { value: 'any', label: 'Any available' },
                        ]}
                      />
                    ) : null}
                  </Group>

                  {staleSelectionNote ? (
                    <DvAlert tone="warning" title="Selection updated">
                      <Text size="sm">{staleSelectionNote}</Text>
                    </DvAlert>
                  ) : null}

                  {numberedMode === 'pick' || offer.dropState !== 'live' ? (
                    <SerialPicker
                      units={data.units}
                      selectedSerials={selectedSerials}
                      maxSelectable={maxAllowed}
                      disabled={offer.dropState !== 'live' || !user}
                      onChange={(next) => {
                        setStaleSelectionNote(null);
                        setSelectedSerials(next);
                      }}
                    />
                  ) : (
                    <DvAlert tone="info" title="Any available mode">
                      <Text size="sm">
                        The server will lock the lowest available serials atomically when you
                        reserve.
                      </Text>
                    </DvAlert>
                  )}
                </Stack>
              </DvCard>
            ) : null}
          </Stack>
        </Grid.Col>

        {/* Right column: Reserve / State panel */}
        <Grid.Col span={{ base: 12, lg: 5 }}>
          <Stack gap="md">
            <DvCard>
              <Stack gap="md">
                <Title order={3} size="h4" c="white">
                  Reserve Offer
                </Title>

                {offer.dropState === 'upcoming' ? (
                  <Stack gap="sm">
                    <DvAlert tone="info" title="Drop opens soon">
                      <Group gap="xs">
                        <Timer size={16} />
                        <Text size="sm">
                          Opens in{' '}
                          <DvCountdown
                            targetIso={offer.opensAt}
                            serverTimeIso={data.serverTime}
                            elapsedLabel="now"
                            onElapsed={() => {
                              void qc.invalidateQueries({ queryKey: queryKeys.offer(offer.id) });
                            }}
                          />
                        </Text>
                      </Group>
                    </DvAlert>
                    <Text size="sm" c="dimmed">
                      Drops cannot be reserved before they open.
                    </Text>
                    <DvButton fullWidth disabled>
                      Reserve unavailable before open
                    </DvButton>
                  </Stack>
                ) : offer.dropState === 'ended' ? (
                  <DvAlert tone="warning" title="Drop ended">
                    <Text size="sm">
                      This drop window has closed and can no longer be reserved.
                    </Text>
                  </DvAlert>
                ) : offer.dropState === 'sold_out' ? (
                  <DvAlert tone="warning" title="Currently sold out">
                    <Text size="sm">
                      Currently sold out — units may return if active reservations expire.
                    </Text>
                  </DvAlert>
                ) : meQuery.isLoading ? (
                  <Center py="sm">
                    <Loader size="sm" color="gold" />
                  </Center>
                ) : meQuery.isError ? (
                  <Stack gap="sm">
                    <DvAlert error={meQuery.error} title="Unable to verify session" />
                    <DvButton dvVariant="secondary" onClick={() => void meQuery.refetch()}>
                      Retry
                    </DvButton>
                  </Stack>
                ) : !user ? (
                  <Stack gap="sm">
                    <Text size="sm" c="dimmed">
                      Sign in to hold stock with a timed reservation.
                    </Text>
                    <DvButton
                      component={Link}
                      to={`/login?next=${encodeURIComponent(`/offers/${offer.id}`)}`}
                      fullWidth
                    >
                      Sign in to reserve
                    </DvButton>
                  </Stack>
                ) : (
                  <Stack gap="md">
                    {myUsage ? (
                      <Group
                        justify="space-between"
                        p="xs"
                        style={{
                          borderRadius: 8,
                          backgroundColor: '#0f172a',
                          border: '1px solid #1e293b',
                        }}
                      >
                        <Text size="xs" c="dimmed">
                          Your limit:
                        </Text>
                        <Text size="xs" c="gray.2" className="dv-tabular">
                          {myUsage.held} held · {myUsage.purchased} purchased ·{' '}
                          <strong style={{ color: '#22d3ee' }}>
                            {myUsage.remainingLimit} remaining
                          </strong>{' '}
                          (max {offer.perPlayerLimit})
                        </Text>
                      </Group>
                    ) : null}

                    {(offer.stockType === StockType.POOLED || numberedMode === 'any') && (
                      <Stack gap={4}>
                        <NumberInput
                          label="Quantity"
                          min={1}
                          max={Math.max(1, maxAllowed)}
                          step={1}
                          allowDecimal={false}
                          value={quantity}
                          onChange={(val) => {
                            const num = typeof val === 'number' ? val : 1;
                            setQuantityAdjustedNote(null);
                            setQuantity(Math.max(1, Math.min(Math.max(1, maxAllowed), num)));
                          }}
                        />
                        {quantityAdjustedNote ? (
                          <Text size="xs" c="orange.3" role="status">
                            {quantityAdjustedNote}
                          </Text>
                        ) : null}
                        <Text size="xs" c="dimmed">
                          Multi-unit reservations are all-or-nothing.
                        </Text>
                      </Stack>
                    )}

                    <Divider color="#1e293b" />

                    <Stack gap="xs">
                      <Checkbox
                        label={
                          <Group gap={6}>
                            <Gift size={14} color="#fbbf24" />
                            <Text size="sm" c="white">
                              Buy as a gift for another player
                            </Text>
                          </Group>
                        }
                        checked={isGift}
                        onChange={(e) => setIsGift(e.currentTarget.checked)}
                      />

                      {isGift ? (
                        <TextInput
                          label="Recipient username"
                          placeholder="e.g. player2"
                          value={recipientUsername}
                          onChange={(e) => setRecipientUsername(e.currentTarget.value)}
                          description="Counts toward the recipient's purchase limit, not yours. A one-time claim link is issued after payment confirmation."
                        />
                      ) : null}
                    </Stack>

                    {!isGift && myUsage && myUsage.remainingLimit === 0 ? (
                      <DvAlert tone="warning" title="Limit reached">
                        <Text size="sm">
                          You have reached the per-player limit ({offer.perPlayerLimit}) for this
                          drop. You can still purchase it as a gift for another player.
                        </Text>
                      </DvAlert>
                    ) : null}

                    <Group justify="space-between" align="baseline">
                      <Text size="sm" c="dimmed">
                        Reservation total
                      </Text>
                      <Text size="xl" fw={800} c="gold.3" className="dv-tabular dv-mono">
                        {effectiveQuantity > 0
                          ? formatPrice(offer.priceCents * effectiveQuantity)
                          : '—'}
                      </Text>
                    </Group>

                    {reserveMutation.isError ? <DvAlert error={reserveMutation.error} /> : null}

                    <DvButton
                      fullWidth
                      size="md"
                      disabled={!canSubmit}
                      loading={reserveMutation.isPending}
                      onClick={() => void handleReserve()}
                    >
                      {reserveMutation.isPending
                        ? 'Reserving…'
                        : effectiveQuantity > 0
                          ? `Reserve ${effectiveQuantity} ${effectiveQuantity === 1 ? 'unit' : 'units'}`
                          : 'Select serial(s) to reserve'}
                    </DvButton>

                    <Group gap={6} align="center">
                      <ShieldCheck size={14} color="#22d3ee" />
                      <Text size="xs" c="dimmed">
                        Idempotent hold — safe against double clicks. Purchase confirms only via
                        signed webhook.
                      </Text>
                    </Group>
                  </Stack>
                )}
              </Stack>
            </DvCard>
          </Stack>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
