import { Box, Group, Text } from '@mantine/core';

export interface DvStockMeterProps {
  total: number;
  available: number;
  reserved: number;
  sold: number;
  compact?: boolean;
}

export function DvStockMeter({
  total,
  available,
  reserved,
  sold,
  compact = false,
}: DvStockMeterProps) {
  const safeTotal = Math.max(1, total);
  const availPct = Math.max(0, Math.min(100, (available / safeTotal) * 100));
  const resPct = Math.max(0, Math.min(100 - availPct, (reserved / safeTotal) * 100));
  const soldPct = Math.max(0, Math.min(100 - availPct - resPct, (sold / safeTotal) * 100));

  return (
    <Box>
      <Box
        role="progressbar"
        aria-label="Stock availability"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={available}
        style={{
          display: 'flex',
          height: compact ? 6 : 8,
          width: '100%',
          overflow: 'hidden',
          borderRadius: 999,
          backgroundColor: '#1e293b',
        }}
      >
        <Box
          style={{
            width: `${availPct}%`,
            backgroundColor: '#22d3ee',
            transition: 'width 200ms ease',
          }}
        />
        <Box
          style={{
            width: `${resPct}%`,
            backgroundColor: '#f59e0b',
            transition: 'width 200ms ease',
          }}
        />
        <Box
          style={{
            width: `${soldPct}%`,
            backgroundColor: '#475569',
            transition: 'width 200ms ease',
          }}
        />
      </Box>

      {compact ? (
        <Group justify="space-between" mt={6} gap="xs">
          <Text size="xs" c="cyan.3" className="dv-tabular" fw={600}>
            {available} left
          </Text>
          <Text size="xs" c="dimmed" className="dv-tabular">
            {total} total
          </Text>
        </Group>
      ) : (
        <Group justify="space-between" mt={8} gap="sm" wrap="wrap">
          <Text size="xs" c="cyan.3" className="dv-tabular" fw={600}>
            Available: {available}
          </Text>
          <Text size="xs" c="gold.3" className="dv-tabular">
            Reserved: {reserved}
          </Text>
          <Text size="xs" c="dimmed" className="dv-tabular">
            Sold: {sold} / {total}
          </Text>
        </Group>
      )}
    </Box>
  );
}
