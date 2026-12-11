import {
  Center,
  Divider,
  Group,
  Loader,
  PasswordInput,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { LogIn, Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useLoginMutation, useMeQuery } from '../api/queries.js';
import { DvAlert, DvButton, DvCard } from '../components/ui/index.js';

export function isSafeNextPath(next: string | null): string {
  if (
    next &&
    next.startsWith('/') &&
    !next.startsWith('//') &&
    !next.includes('\\') &&
    !/[\x00-\x1f\x7f]/.test(next)
  ) {
    return next;
  }
  return '/';
}

const DEMO_ACCOUNTS = [
  { username: 'player1', password: 'player1234', label: 'Player 1 (Aria Vance)' },
  { username: 'player2', password: 'player1234', label: 'Player 2 (Kai Mercer)' },
  { username: 'player3', password: 'player1234', label: 'Player 3 (Nova Lin)' },
  { username: 'player4', password: 'player1234', label: 'Player 4 (Rook Sterling)' },
  { username: 'player5', password: 'player1234', label: 'Player 5 (Zara Kestrel)' },
  { username: 'admin', password: 'admin1234', label: 'Admin (Vault Operator)' },
] as const;

export function LoginPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const meQuery = useMeQuery();
  const loginMutation = useLoginMutation();

  const safeNext = isSafeNextPath(searchParams.get('next'));

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  if (meQuery.isLoading) {
    return (
      <Center py="xl">
        <Loader color="gold" />
      </Center>
    );
  }

  if (meQuery.data) {
    return <Navigate to={safeNext} replace />;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    try {
      await loginMutation.mutateAsync({ username: username.trim(), password });
      navigate(safeNext, { replace: true });
    } catch {
      // Error surfaced via loginMutation.error in DvAlert
    }
  };

  return (
    <Center py="lg">
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg" style={{ width: '100%', maxWidth: 860 }}>
        <DvCard>
          <form onSubmit={(e) => void handleSubmit(e)}>
            <Stack gap="md">
              <Stack gap={4}>
                <Title order={1} size="h2" c="white">
                  Sign in to DropVault
                </Title>
                <Text size="sm" c="dimmed">
                  Authenticate to reserve stock, pay, or open gifts.
                </Text>
              </Stack>

              {loginMutation.isError ? <DvAlert error={loginMutation.error} /> : null}

              <TextInput
                label="Username"
                placeholder="player1"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.currentTarget.value)}
                required
              />

              <PasswordInput
                label="Password"
                placeholder="••••••••"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.currentTarget.value)}
                required
              />

              <DvButton
                type="submit"
                fullWidth
                leftSection={<LogIn size={16} />}
                loading={loginMutation.isPending}
              >
                Sign in
              </DvButton>
            </Stack>
          </form>
        </DvCard>

        <DvCard>
          <Stack gap="md">
            <Group gap="xs">
              <Users size={18} color="#fbbf24" />
              <Title order={2} size="h4" c="white">
                Demo accounts
              </Title>
            </Group>
            <Text size="xs" c="dimmed">
              Click any seeded account below to populate the sign-in form.
            </Text>

            <Divider color="#1e293b" />

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              {DEMO_ACCOUNTS.map((acct) => (
                <DvButton
                  key={acct.username}
                  dvVariant="secondary"
                  size="xs"
                  onClick={() => {
                    setUsername(acct.username);
                    setPassword(acct.password);
                  }}
                >
                  {acct.label}
                </DvButton>
              ))}
            </SimpleGrid>

            <Text size="xs" c="dimmed" className="dv-mono">
              Players: player1..player5 / player1234 · Admin: admin / admin1234
            </Text>
          </Stack>
        </DvCard>
      </SimpleGrid>
    </Center>
  );
}
