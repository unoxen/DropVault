import { MantineProvider } from '@mantine/core';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DvCountdown } from '../src/components/ui/DvCountdown.js';
import { formatRemainingDuration } from '../src/components/ui/DvFormat.js';
import { dropVaultTheme } from '../src/theme/theme.js';

describe('DvCountdown & formatRemainingDuration', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('formats days, hours, and minutes deterministically', () => {
    expect(formatRemainingDuration(0)).toBe('00:00');
    expect(formatRemainingDuration(500)).toBe('00:01');
    expect(formatRemainingDuration(5 * 60_000)).toBe('05:00');
    expect(formatRemainingDuration(2 * 3_600_000 + 3 * 60_000 + 4_000)).toBe('02:03:04');
    expect(formatRemainingDuration(86_400_000 + 2 * 3_600_000 + 3 * 60_000 + 4_000)).toBe(
      '1d 02:03:04',
    );
  });

  it('compensates for client/server clock skew and invokes onElapsed exactly once', () => {
    vi.useFakeTimers();
    // Client clock is 1 hour behind serverTimeIso
    vi.setSystemTime(new Date('2026-12-11T00:00:00.000Z'));

    const serverTimeIso = '2026-12-11T01:00:00.000Z';
    const targetIso = '2026-12-11T01:00:02.000Z';
    const onElapsed = vi.fn();

    render(
      <MantineProvider theme={dropVaultTheme} forceColorScheme="dark">
        <DvCountdown
          targetIso={targetIso}
          serverTimeIso={serverTimeIso}
          elapsedLabel="open now"
          onElapsed={onElapsed}
        />
      </MantineProvider>,
    );

    // Server-relative remaining is 2 seconds (not 1h 00m 02s!)
    expect(screen.getByText('00:02')).toBeInTheDocument();
    expect(onElapsed).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText('00:01')).toBeInTheDocument();
    expect(onElapsed).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.getByText('open now')).toBeInTheDocument();
    expect(onElapsed).toHaveBeenCalledTimes(1);

    // Further timer advancement must NOT invoke onElapsed a second time
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onElapsed).toHaveBeenCalledTimes(1);
  });

  it('invokes the latest onElapsed callback without stale closures after re-render', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T01:00:00.000Z'));

    const serverTimeIso = '2026-12-11T01:00:00.000Z';
    const targetIso = '2026-12-11T01:00:02.000Z';
    const initialCallback = vi.fn();
    const updatedCallback = vi.fn();

    const { rerender } = render(
      <MantineProvider theme={dropVaultTheme} forceColorScheme="dark">
        <DvCountdown
          targetIso={targetIso}
          serverTimeIso={serverTimeIso}
          onElapsed={initialCallback}
        />
      </MantineProvider>,
    );

    rerender(
      <MantineProvider theme={dropVaultTheme} forceColorScheme="dark">
        <DvCountdown
          targetIso={targetIso}
          serverTimeIso={serverTimeIso}
          onElapsed={updatedCallback}
        />
      </MantineProvider>,
    );

    act(() => {
      vi.advanceTimersByTime(2500);
    });

    expect(initialCallback).not.toHaveBeenCalled();
    expect(updatedCallback).toHaveBeenCalledTimes(1);
  });
});
