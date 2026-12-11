import { Center, Group, Stack } from '@mantine/core';
import { DvAlert } from './DvAlert.js';
import { DvButton } from './DvButton.js';
import { DvCard } from './DvCard.js';

export interface SessionErrorCardProps {
  error: unknown;
  onRetry: () => void;
}

export function SessionErrorCard({ error, onRetry }: SessionErrorCardProps) {
  return (
    <Center py="xl">
      <DvCard style={{ width: '100%', maxWidth: 480 }}>
        <Stack gap="md">
          <DvAlert error={error} title="Unable to verify session" />
          <Group justify="flex-end">
            <DvButton dvVariant="secondary" onClick={onRetry}>
              Retry
            </DvButton>
          </Group>
        </Stack>
      </DvCard>
    </Center>
  );
}
