import { MantineProvider } from '@mantine/core';
import type { OfferUnitDto } from '@dropvault/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SerialPicker } from '../src/components/SerialPicker.js';
import { dropVaultTheme } from '../src/theme/theme.js';

function makeUnits(
  count: number,
  overrides: Record<number, OfferUnitDto['state']> = {},
): OfferUnitDto[] {
  return Array.from({ length: count }, (_, idx) => {
    const serial = idx + 1;
    return {
      serial,
      state: overrides[serial] ?? 'available',
    };
  });
}

function renderPicker({
  units,
  initialSelected = [],
  maxSelectable = 2,
  disabled = false,
  onChangeSpy,
}: {
  units: OfferUnitDto[];
  initialSelected?: number[];
  maxSelectable?: number;
  disabled?: boolean;
  onChangeSpy?: (next: number[]) => void;
}) {
  function Harness() {
    const [selected, setSelected] = useState<number[]>(initialSelected);
    return (
      <MantineProvider theme={dropVaultTheme} forceColorScheme="dark">
        <SerialPicker
          units={units}
          selectedSerials={selected}
          maxSelectable={maxSelectable}
          disabled={disabled}
          onChange={(next) => {
            onChangeSpy?.(next);
            setSelected(next);
          }}
        />
      </MantineProvider>
    );
  }

  return render(<Harness />);
}

describe('SerialPicker', () => {
  it('renders all 4 unit states with accessible labels', () => {
    const units = makeUnits(4, {
      1: 'available',
      2: 'reserved_by_others',
      3: 'reserved_by_me',
      4: 'sold',
    });

    renderPicker({ units });

    expect(screen.getByRole('grid', { name: 'Numbered serial picker' })).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: 'Serial #1, available' })).toHaveAttribute(
      'data-state',
      'available',
    );
    expect(screen.getByRole('gridcell', { name: 'Serial #2, reserved by others' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('gridcell', { name: 'Serial #3, reserved by you' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('gridcell', { name: 'Serial #4, sold' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('supports roving tabIndex and keyboard navigation (arrows, Home/End, PageUp/PageDown, Enter/Space)', async () => {
    const user = userEvent.setup();
    const onChangeSpy = vi.fn();
    const units = makeUnits(65, {
      2: 'sold',
      3: 'reserved_by_others',
      4: 'reserved_by_me',
    });

    renderPicker({ units, maxSelectable: 3, onChangeSpy });

    const cell1 = screen.getByRole('gridcell', { name: /Serial #1,/ });
    expect(cell1).toHaveAttribute('tabindex', '0');

    cell1.focus();
    expect(cell1).toHaveFocus();

    // Select #1 with Space
    await user.keyboard(' ');
    expect(onChangeSpy).toHaveBeenLastCalledWith([1]);
    expect(screen.getByRole('gridcell', { name: 'Serial #1, selected' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // ArrowRight moves onto #2 (sold), pressing Enter must NOT select it
    await user.keyboard('{ArrowRight}');
    const cell2 = screen.getByRole('gridcell', { name: 'Serial #2, sold' });
    expect(cell2).toHaveFocus();
    expect(cell2).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('gridcell', { name: 'Serial #1, selected' })).toHaveAttribute(
      'tabindex',
      '-1',
    );

    await user.keyboard('{Enter}');
    expect(onChangeSpy).toHaveBeenCalledTimes(1);

    // ArrowRight onto #3 (reserved_by_others) and #4 (reserved_by_me) — neither selectable
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('gridcell', { name: 'Serial #3, reserved by others' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('gridcell', { name: 'Serial #4, reserved by you' })).toHaveFocus();
    await user.keyboard(' ');
    expect(onChangeSpy).toHaveBeenCalledTimes(1);

    // ArrowDown from #4 (+10 cols) -> #14 (available), select with Enter
    await user.keyboard('{ArrowDown}');
    const cell14 = screen.getByRole('gridcell', { name: 'Serial #14, available' });
    expect(cell14).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onChangeSpy).toHaveBeenLastCalledWith([1, 14]);

    // ArrowUp -> #4, ArrowLeft -> #3
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('gridcell', { name: 'Serial #4, reserved by you' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('gridcell', { name: 'Serial #3, reserved by others' })).toHaveFocus();

    // PageDown (+50) -> #53, PageUp (-50) -> #3
    await user.keyboard('{PageDown}');
    expect(screen.getByRole('gridcell', { name: 'Serial #53, available' })).toHaveFocus();
    await user.keyboard('{PageUp}');
    expect(screen.getByRole('gridcell', { name: 'Serial #3, reserved by others' })).toHaveFocus();

    // End -> #65, Home -> #1
    await user.keyboard('{End}');
    expect(screen.getByRole('gridcell', { name: 'Serial #65, available' })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByRole('gridcell', { name: 'Serial #1, selected' })).toHaveFocus();
  });

  it('enforces maxSelectable for multi-select and allows replacing when maxSelectable=1', async () => {
    const user = userEvent.setup();
    const onChangeSpy = vi.fn();

    const { unmount } = renderPicker({
      units: makeUnits(5),
      maxSelectable: 2,
      onChangeSpy,
    });

    await user.click(screen.getByRole('gridcell', { name: 'Serial #1, available' }));
    await user.click(screen.getByRole('gridcell', { name: 'Serial #2, available' }));
    await user.click(screen.getByRole('gridcell', { name: 'Serial #3, available' }));

    expect(onChangeSpy).toHaveBeenCalledTimes(2);
    expect(onChangeSpy).toHaveBeenLastCalledWith([1, 2]);
    expect(screen.getByText('Limit of 2 serials reached')).toBeInTheDocument();

    // Deselecting #1 frees a slot
    await user.click(screen.getByRole('gridcell', { name: 'Serial #1, selected' }));
    expect(onChangeSpy).toHaveBeenLastCalledWith([2]);

    unmount();

    const singleSpy = vi.fn();
    renderPicker({
      units: makeUnits(3),
      maxSelectable: 1,
      onChangeSpy: singleSpy,
    });

    await user.click(screen.getByRole('gridcell', { name: 'Serial #1, available' }));
    await user.click(screen.getByRole('gridcell', { name: 'Serial #3, available' }));
    expect(singleSpy).toHaveBeenLastCalledWith([3]);

    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(singleSpy).toHaveBeenLastCalledWith([]);
  });

  it('blocks selection when disabled=true even for available units', async () => {
    const user = userEvent.setup();
    const onChangeSpy = vi.fn();

    renderPicker({
      units: makeUnits(3),
      disabled: true,
      onChangeSpy,
    });

    const cell1 = screen.getByRole('gridcell', { name: 'Serial #1, available' });
    expect(cell1).toHaveAttribute('aria-disabled', 'true');
    await user.click(cell1);
    cell1.focus();
    await user.keyboard('{Enter}');

    expect(onChangeSpy).not.toHaveBeenCalled();
  });
});
