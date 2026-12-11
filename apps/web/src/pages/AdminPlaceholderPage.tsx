import { Center, Loader, Stack, Text, Title } from '@mantine/core';
import { Shield } from 'lucide-react';
import { Link, Navigate } from 'react-router-dom';
import { useMeQuery } from '../api/queries.js';
import { DvAlert, DvButton, DvCard, SessionErrorCard } from '../components/ui/index.js';

export function AdminPlaceholderPage() {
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
    return <Navigate to="/login?next=%2Fadmin" replace />;
  }

  if (meQuery.data.role !== 'admin') {
    return (
      <Center py="xl">
        <DvCard style={{ width: '100%', maxWidth: 480 }}>
          <Stack gap="md">
            <DvAlert tone="error" title="403 — Admin access required">
              <Text size="sm">
                This route is restricted to DropVault operators. Your account does not have admin
                privileges.
              </Text>
            </DvAlert>
            <DvButton component={Link} to="/" dvVariant="secondary">
              Return to drops
            </DvButton>
          </Stack>
        </DvCard>
      </Center>
    );
  }

  return (
    <Center py="xl">
      <DvCard style={{ width: '100%', maxWidth: 540 }}>
        <Stack gap="md" align="flex-start">
          <Shield size={28} color="#fbbf24" />
          <Title order={1} size="h3" c="white">
            Back Office
          </Title>
          <Text size="sm" c="dimmed">
            Back office UI is implemented in Step 8 (drop management, live stock reconciliation, and
            order inspection).
          </Text>
          <DvButton component={Link} to="/" dvVariant="secondary">
            Return to storefront
          </DvButton>
        </Stack>
      </DvCard>
    </Center>
  );
}
