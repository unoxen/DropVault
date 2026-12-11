import { Center, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { BarChart3, ClipboardList, PlusCircle, Shield } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useMeQuery } from '../../api/queries.js';
import { DvAlert, DvBadge, DvButton, DvCard, SessionErrorCard } from '../../components/ui/index.js';

export function AdminLayout() {
  const location = useLocation();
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
    return (
      <Navigate
        to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}
        replace
      />
    );
  }

  // Return before rendering <Outlet /> so non-admin users trigger zero /api/admin/* requests.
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

  const isStockActive = location.pathname.startsWith('/admin/stock');
  const isCreateActive = location.pathname.startsWith('/admin/drops');
  const isOrdersActive = location.pathname.startsWith('/admin/orders');

  return (
    <Stack gap="lg">
      <DvCard>
        <Group justify="space-between" align="center" wrap="wrap" gap="md">
          <Group gap="sm" wrap="wrap">
            <Shield size={22} color="#fbbf24" />
            <Stack gap={2}>
              <Group gap="xs" wrap="wrap">
                <Title order={1} size="h2" c="white">
                  Back Office
                </Title>
                <DvBadge kind="custom" color="gold" label="ADMIN" />
              </Group>
              <Text size="xs" c="dimmed">
                Signed in as {meQuery.data.displayName} (@{meQuery.data.username})
              </Text>
            </Stack>
          </Group>

          <nav aria-label="Back Office">
            <Group gap="xs" wrap="wrap">
              <DvButton
                component={Link}
                to="/admin/stock"
                size="xs"
                leftSection={<BarChart3 size={14} />}
                dvVariant={isStockActive ? 'secondary' : 'ghost'}
                aria-current={isStockActive ? 'page' : undefined}
              >
                Live Stock
              </DvButton>
              <DvButton
                component={Link}
                to="/admin/drops/new"
                size="xs"
                leftSection={<PlusCircle size={14} />}
                dvVariant={isCreateActive ? 'secondary' : 'ghost'}
                aria-current={isCreateActive ? 'page' : undefined}
              >
                Create Drop
              </DvButton>
              <DvButton
                component={Link}
                to="/admin/orders"
                size="xs"
                leftSection={<ClipboardList size={14} />}
                dvVariant={isOrdersActive ? 'secondary' : 'ghost'}
                aria-current={isOrdersActive ? 'page' : undefined}
              >
                Orders & Webhooks
              </DvButton>
            </Group>
          </nav>
        </Group>
      </DvCard>

      <Outlet />
    </Stack>
  );
}
