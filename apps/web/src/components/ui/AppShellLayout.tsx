import { Anchor, Container, Group, Text } from '@mantine/core';
import { Shield, ShoppingBag, Sparkles, LogIn, LogOut } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useLogoutMutation, useMeQuery } from '../../api/queries.js';
import { DvBadge } from './DvBadge.js';
import { DvButton } from './DvButton.js';

export interface AppShellLayoutProps {
  children: ReactNode;
}

export function AppShellLayout({ children }: AppShellLayoutProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { data: user, isLoading } = useMeQuery();
  const logoutMutation = useLogoutMutation();

  const isDropsActive = location.pathname === '/' || location.pathname.startsWith('/offers/');
  const isOrdersActive =
    location.pathname === '/orders' || location.pathname.startsWith('/orders/');
  const isAdminActive = location.pathname.startsWith('/admin');

  const handleLogout = async () => {
    try {
      await logoutMutation.mutateAsync();
      navigate('/');
    } catch {
      // Logout failed; session query remains intact
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header className="dv-header-glass" style={{ position: 'sticky', top: 0, zIndex: 50 }}>
        <Container size="xl" py="sm">
          <Group justify="space-between" gap="md" wrap="wrap">
            <Group gap="xl" wrap="wrap">
              <Anchor
                component={Link}
                to="/"
                underline="never"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
              >
                <Sparkles size={20} color="#fbbf24" />
                <Text fw={800} size="lg" c="white" style={{ letterSpacing: '-0.02em' }}>
                  Drop<span style={{ color: '#fbbf24' }}>Vault</span>
                </Text>
              </Anchor>

              <nav aria-label="Primary navigation">
                <Group gap="xs">
                  <DvButton
                    component={Link}
                    to="/"
                    size="xs"
                    dvVariant={isDropsActive ? 'secondary' : 'ghost'}
                  >
                    Drops
                  </DvButton>
                  <DvButton
                    component={Link}
                    to="/orders"
                    size="xs"
                    leftSection={<ShoppingBag size={14} />}
                    dvVariant={isOrdersActive ? 'secondary' : 'ghost'}
                  >
                    My Purchases
                  </DvButton>
                  {user?.role === 'admin' ? (
                    <DvButton
                      component={Link}
                      to="/admin"
                      size="xs"
                      leftSection={<Shield size={14} />}
                      dvVariant={isAdminActive ? 'secondary' : 'ghost'}
                    >
                      Back Office
                    </DvButton>
                  ) : null}
                </Group>
              </nav>
            </Group>

            <Group gap="sm">
              {isLoading ? (
                <Text size="xs" c="dimmed">
                  Checking session…
                </Text>
              ) : user ? (
                <>
                  <Group gap={6}>
                    <Text size="sm" fw={600} c="white">
                      {user.displayName}
                    </Text>
                    <DvBadge
                      kind="custom"
                      color={user.role === 'admin' ? 'gold' : 'cyan'}
                      label={user.role.toUpperCase()}
                    />
                  </Group>
                  <DvButton
                    size="xs"
                    dvVariant="ghost"
                    leftSection={<LogOut size={14} />}
                    loading={logoutMutation.isPending}
                    onClick={() => void handleLogout()}
                  >
                    Sign out
                  </DvButton>
                </>
              ) : (
                <DvButton
                  component={Link}
                  to={
                    location.pathname === '/login'
                      ? location.pathname + location.search
                      : `/login?next=${encodeURIComponent(location.pathname + location.search)}`
                  }
                  size="xs"
                  dvVariant="primary"
                  leftSection={<LogIn size={14} />}
                >
                  Sign in
                </DvButton>
              )}
            </Group>
          </Group>
        </Container>
      </header>

      <main style={{ flex: 1 }}>
        <Container size="xl" py="xl">
          {children}
        </Container>
      </main>
    </div>
  );
}
