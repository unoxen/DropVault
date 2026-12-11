import { Center, CopyButton, Divider, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { ErrorCode, type AuthUser } from '@dropvault/shared';
import { Check, Copy, Gift } from 'lucide-react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ApiError } from '../api/client.js';
import { useClaimGiftMutation, useMeQuery } from '../api/queries.js';
import {
  DvAlert,
  DvButton,
  DvCard,
  DvQrCode,
  SessionErrorCard,
  formatDateTime,
  formatSerials,
} from '../components/ui/index.js';

export function GiftClaimPage() {
  const { token } = useParams<{ token: string }>();
  const meQuery = useMeQuery();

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
    const nextPath = `/gift/${token ?? ''}`;
    return <Navigate to={`/login?next=${encodeURIComponent(nextPath)}`} replace />;
  }

  return <GiftClaimView key={token ?? ''} token={token} user={meQuery.data} />;
}

function GiftClaimView({ token, user }: { token: string | undefined; user: AuthUser }) {
  const claimMutation = useClaimGiftMutation();

  const handleOpenGift = () => {
    if (!token || claimMutation.isPending) return;
    claimMutation.mutate(token);
  };

  const apiError = claimMutation.error instanceof ApiError ? claimMutation.error : null;
  const isInvalidLinkError =
    apiError !== null && (apiError.code === ErrorCode.GIFT_LINK_INVALID || apiError.status === 404);
  const isTransientError =
    claimMutation.isError && apiError?.code !== ErrorCode.ALREADY_CLAIMED && !isInvalidLinkError;

  return (
    <Center py="xl">
      <DvCard style={{ width: '100%', maxWidth: 520 }}>
        {claimMutation.isSuccess ? (
          <Stack gap="md" align="center">
            <Group gap="xs">
              <Gift size={22} color="#fbbf24" />
              <Title order={2} size="h3" c="white">
                Gift unlocked!
              </Title>
            </Group>

            <Text size="sm" c="gray.2" ta="center">
              <strong>{claimMutation.data.receipt.offerTitle}</strong> (
              {claimMutation.data.receipt.gameName})
            </Text>

            {claimMutation.data.receipt.giftedBy ? (
              <Text size="xs" c="violet.3">
                Gifted by {claimMutation.data.receipt.giftedBy.displayName} (@
                {claimMutation.data.receipt.giftedBy.username})
              </Text>
            ) : null}

            <Text size="xs" c="dimmed" className="dv-tabular">
              {claimMutation.data.receipt.serials
                ? `Serials: ${formatSerials(claimMutation.data.receipt.serials)}`
                : `Quantity: ${claimMutation.data.receipt.quantity}`}{' '}
              · Claimed {formatDateTime(claimMutation.data.claimedAt)}
            </Text>

            <DvQrCode value={claimMutation.data.receipt.qrPayload} />

            <Divider color="#1e293b" style={{ width: '100%' }} />

            <Group justify="space-between" style={{ width: '100%' }}>
              <Text size="xs" className="dv-mono" c="gold.3">
                {claimMutation.data.receiptId}
              </Text>
              <CopyButton value={claimMutation.data.receiptId}>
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

            <DvButton component={Link} to="/orders" fullWidth>
              Go to My Purchases
            </DvButton>
          </Stack>
        ) : apiError?.code === ErrorCode.ALREADY_CLAIMED ? (
          <Stack gap="md">
            <DvAlert tone="info" title="Gift already opened">
              <Text size="sm">
                You have already opened this gift. Your receipt and QR code are available in My
                Purchases.
              </Text>
            </DvAlert>
            <DvButton component={Link} to="/orders" fullWidth>
              Go to My Purchases
            </DvButton>
          </Stack>
        ) : isInvalidLinkError ? (
          <Stack gap="md">
            <DvAlert error={apiError} title="Unable to open gift">
              <Text size="sm">
                This gift link is invalid, expired, or belongs to a different account.
              </Text>
            </DvAlert>
            <DvButton component={Link} to="/" dvVariant="secondary" fullWidth>
              Browse drops
            </DvButton>
          </Stack>
        ) : (
          <Stack gap="md" align="center" ta="center">
            <Gift size={32} color="#fbbf24" />
            <Title order={2} size="h3" c="white">
              You received a DropVault gift
            </Title>
            <Text size="sm" c="dimmed">
              Signed in as <strong>{user.displayName}</strong> (@{user.username}). Click below to
              open your gift and reveal your receipt.
            </Text>
            {isTransientError ? (
              <div style={{ width: '100%', textAlign: 'left' }}>
                <DvAlert error={claimMutation.error} title="Unable to open gift" />
              </div>
            ) : null}
            <DvButton
              size="md"
              fullWidth
              disabled={!token || claimMutation.isPending}
              loading={claimMutation.isPending}
              onClick={handleOpenGift}
            >
              Open gift
            </DvButton>
          </Stack>
        )}
      </DvCard>
    </Center>
  );
}
