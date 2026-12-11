import { MantineProvider } from '@mantine/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  DateTimeRangeFilter,
  type DateTimeRangeValue,
} from '../src/components/DateTimeRangeFilter.js';
import { DvCard } from '../src/components/ui/DvCard.js';
import { dropVaultTheme } from '../src/theme/theme.js';

function renderFilter(
  initial: DateTimeRangeValue = {},
  onChangeSpy?: (val: DateTimeRangeValue) => void,
) {
  function Harness() {
    const [val, setVal] = useState<DateTimeRangeValue>(initial);
    return (
      <MantineProvider theme={dropVaultTheme} forceColorScheme="dark">
        <DateTimeRangeFilter
          value={val}
          onChange={(next) => {
            onChangeSpy?.(next);
            setVal(next);
          }}
        />
      </MantineProvider>
    );
  }

  return render(<Harness />);
}

describe('DateTimeRangeFilter', () => {
  it('selects start date+time and end date+time in one unified dialog and emits ISO-8601 range', async () => {
    const user = userEvent.setup();
    const onChangeSpy = vi.fn();

    renderFilter({}, onChangeSpy);

    const trigger = screen.getByRole('button', { name: /Any opening time/i });
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const dialog = screen.getByRole('dialog', { name: 'Opening time range' });

    // Pick "From" day (10th of current viewed month)
    const day10 = within(dialog).getByRole('button', { name: /\b10, / });
    const day10DateAttr = day10.getAttribute('data-date')!;
    await user.click(day10);

    // Clicking From automatically advances to To; switch back to From to pick From time (09:30)
    await user.click(within(dialog).getByRole('button', { name: /From \(start\)/i }));
    await user.click(within(dialog).getByRole('button', { name: 'From hour 09' }));
    await user.click(within(dialog).getByRole('button', { name: 'From minute 30' }));

    // Switch to To endpoint, pick day 12 and time 18:15
    await user.click(within(dialog).getByRole('button', { name: /To \(end\)/i }));
    const day12 = within(dialog).getByRole('button', { name: /\b12, / });
    const day12DateAttr = day12.getAttribute('data-date')!;
    await user.click(day12);
    await user.click(within(dialog).getByRole('button', { name: 'To hour 18' }));
    await user.click(within(dialog).getByRole('button', { name: 'To minute 15' }));

    const applyBtn = within(dialog).getByRole('button', { name: 'Apply' });
    expect(applyBtn).toBeEnabled();
    await user.click(applyBtn);

    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    const emitted = onChangeSpy.mock.calls[0]![0] as DateTimeRangeValue;
    expect(emitted.from).toBeDefined();
    expect(emitted.to).toBeDefined();

    const [fy, fm, fd] = day10DateAttr.split('-').map(Number);
    const [ty, tm, td] = day12DateAttr.split('-').map(Number);
    const expectedFrom = new Date(fy!, fm! - 1, fd!, 9, 30, 0, 0);
    const expectedTo = new Date(ty!, tm! - 1, td!, 18, 15, 0, 0);

    expect(emitted.from).toBe(expectedFrom.toISOString());
    expect(emitted.to).toBe(expectedTo.toISOString());
  });

  it('shows validation error and disables Apply when end time is before start time, supports Cancel, and clears cleanly', async () => {
    const user = userEvent.setup();
    const onChangeSpy = vi.fn();

    const initFrom = new Date(2026, 11, 10, 11, 0, 0, 0).toISOString();
    const initTo = new Date(2026, 11, 12, 11, 0, 0, 0).toISOString();

    renderFilter(
      {
        from: initFrom,
        to: initTo,
      },
      onChangeSpy,
    );

    const trigger = screen.getByRole('button', { name: /Dec 10.*Dec 12/i });
    await user.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Opening time range' });

    // Switch to To and pick Dec 8 (before Dec 10)
    await user.click(within(dialog).getByRole('button', { name: /To \(end\)/i }));
    await user.click(within(dialog).getByRole('button', { name: 'December 8, 2026' }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'End time must be after start time.',
    );
    const applyBtn = within(dialog).getByRole('button', { name: 'Apply' });
    expect(applyBtn).toBeDisabled();

    // Cancel discards draft changes without calling onChange
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onChangeSpy).not.toHaveBeenCalled();

    // Clear button resets committed range to {}
    await user.click(screen.getByRole('button', { name: 'Clear opening time filter' }));
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(onChangeSpy).toHaveBeenLastCalledWith({});
    expect(screen.getByRole('button', { name: /Any opening time/i })).toBeInTheDocument();
  });

  it('supports fine -1m/+1m steppers, quick presets, and Escape without emitting', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const baseFrom = new Date(2026, 5, 15, 10, 30, 0, 0);
    const baseTo = new Date(2026, 5, 15, 11, 30, 0, 0);
    vi.setSystemTime(baseFrom);

    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChangeSpy = vi.fn();

      renderFilter({}, onChangeSpy);

      await user.click(screen.getByRole('button', { name: /Any opening time/i }));
      const dialog = screen.getByRole('dialog', { name: 'Opening time range' });

      // Apply Next 1h preset then adjust From minute via +1m / -1m steppers
      await user.click(within(dialog).getByRole('button', { name: 'Next 1h' }));
      const fromEndpoint = within(dialog).getByRole('button', { name: /From \(start\)/i });
      expect(fromEndpoint).toHaveTextContent('Jun 15, 10:30');

      await user.click(within(dialog).getByRole('button', { name: 'Increase minute' }));
      expect(fromEndpoint).toHaveTextContent('Jun 15, 10:31');

      await user.click(within(dialog).getByRole('button', { name: 'Decrease minute' }));
      expect(fromEndpoint).toHaveTextContent('Jun 15, 10:30');

      // Press Escape to dismiss without calling onChange
      await user.keyboard('{Escape}');
      expect(onChangeSpy).not.toHaveBeenCalled();

      // Re-open, click Next 1h, step +1m, and Apply -> emits from shifted by +60_000ms
      await user.click(screen.getByRole('button', { name: /Any opening time/i }));
      const dialog2 = screen.getByRole('dialog', { name: 'Opening time range' });
      await user.click(within(dialog2).getByRole('button', { name: 'Next 1h' }));
      await user.click(within(dialog2).getByRole('button', { name: 'Increase minute' }));
      await user.click(within(dialog2).getByRole('button', { name: 'Apply' }));

      expect(onChangeSpy).toHaveBeenCalledTimes(1);
      const emittedPlus = onChangeSpy.mock.calls[0]![0] as DateTimeRangeValue;
      expect(Date.parse(emittedPlus.from!) - baseFrom.getTime()).toBe(60_000);
      expect(emittedPlus.to).toBe(baseTo.toISOString());

      // Re-open, step -1m, and Apply -> shifts back by -60_000ms (exact 1h range)
      await user.click(screen.getByRole('button', { name: /Jun 15, 10:31/i }));
      const dialog3 = screen.getByRole('dialog', { name: 'Opening time range' });
      await user.click(within(dialog3).getByRole('button', { name: 'Decrease minute' }));
      await user.click(within(dialog3).getByRole('button', { name: 'Apply' }));

      expect(onChangeSpy).toHaveBeenCalledTimes(2);
      const emittedMinus = onChangeSpy.mock.calls[1]![0] as DateTimeRangeValue;
      expect(Date.parse(emittedMinus.from!) - Date.parse(emittedPlus.from!)).toBe(-60_000);
      expect(Date.parse(emittedMinus.to!) - Date.parse(emittedMinus.from!)).toBe(60 * 60_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('portals the dialog outside DvCard so Card overflow:hidden does not clip it', async () => {
    const user = userEvent.setup();

    render(
      <MantineProvider theme={dropVaultTheme} forceColorScheme="dark">
        <DvCard data-testid="filter-card">
          <DateTimeRangeFilter value={{}} onChange={() => {}} />
        </DvCard>
      </MantineProvider>,
    );

    await user.click(screen.getByRole('button', { name: /Any opening time/i }));

    const card = screen.getByTestId('filter-card');
    const dialog = screen.getByRole('dialog', { name: 'Opening time range' });
    expect(dialog).toBeInTheDocument();
    expect(card.contains(dialog)).toBe(false);
  });

  it('clamps fallback day to end of viewed month when picking time on the 31st before picking a day', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 0, 31, 12, 0, 0));

    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChangeSpy = vi.fn();

      renderFilter({}, onChangeSpy);

      await user.click(screen.getByRole('button', { name: /Any opening time/i }));
      const dialog = screen.getByRole('dialog', { name: 'Opening time range' });

      await user.click(within(dialog).getByRole('button', { name: 'Next month' }));
      expect(within(dialog).getByText('February 2026')).toBeInTheDocument();

      await user.click(within(dialog).getByRole('button', { name: 'From hour 09' }));

      const fromEndpoint = within(dialog).getByRole('button', { name: /From \(start\)/i });
      expect(fromEndpoint).toHaveTextContent('Feb 28, 09:00');
      expect(within(dialog).getByRole('button', { name: 'February 28, 2026' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );

      await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
      expect(onChangeSpy).toHaveBeenCalledWith({
        from: new Date(2026, 1, 28, 9, 0, 0, 0).toISOString(),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports custom dialogLabel and emptyLabel props while keeping default labels intact', async () => {
    const user = userEvent.setup();

    render(
      <MantineProvider theme={dropVaultTheme} forceColorScheme="dark">
        <DateTimeRangeFilter
          value={{}}
          onChange={() => {}}
          label="Drop window (opens → ends)"
          dialogLabel="Drop window range"
          emptyLabel="Select opening and closing times"
        />
      </MantineProvider>,
    );

    const trigger = screen.getByRole('button', { name: 'Select opening and closing times' });
    await user.click(trigger);

    expect(screen.getByRole('dialog', { name: 'Drop window range' })).toBeInTheDocument();
  });
});
