import { Box, Group, Stack, Text } from '@mantine/core';
import type { OfferUnitDto } from '@dropvault/shared';
import { Check, Lock, UserCheck, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { DvButton } from './ui/DvButton.js';
import { formatSerials } from './ui/DvFormat.js';

export const SERIAL_GRID_COLS = 10;

export interface SerialPickerProps {
  units: OfferUnitDto[];
  selectedSerials: number[];
  maxSelectable: number;
  disabled?: boolean;
  onChange: (nextSerials: number[]) => void;
}

export function SerialPicker({
  units,
  selectedSerials,
  maxSelectable,
  disabled = false,
  onChange,
}: SerialPickerProps) {
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [limitHint, setLimitHint] = useState<string | null>(null);
  const cellRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedSet = useMemo(() => new Set(selectedSerials), [selectedSerials]);

  useEffect(() => {
    if (units.length === 0) {
      setFocusedIndex(0);
      return;
    }
    setFocusedIndex((prev) => Math.min(prev, units.length - 1));
  }, [units.length]);

  useEffect(() => {
    if (selectedSerials.length < maxSelectable) {
      setLimitHint(null);
    }
  }, [selectedSerials.length, maxSelectable]);

  const rows = useMemo(() => {
    const grouped: Array<{
      rowIndex: number;
      cells: Array<{ unit: OfferUnitDto; index: number }>;
    }> = [];
    for (let i = 0; i < units.length; i += SERIAL_GRID_COLS) {
      const slice = units.slice(i, i + SERIAL_GRID_COLS);
      grouped.push({
        rowIndex: Math.floor(i / SERIAL_GRID_COLS),
        cells: slice.map((unit, offset) => ({ unit, index: i + offset })),
      });
    }
    return grouped;
  }, [units]);

  const moveFocus = (nextIndex: number) => {
    if (units.length === 0) return;
    const clamped = Math.max(0, Math.min(units.length - 1, nextIndex));
    setFocusedIndex(clamped);
    const el = cellRefs.current[clamped];
    if (el) {
      el.focus();
      el.scrollIntoView({ block: 'nearest' });
    }
  };

  const toggleUnit = (unit: OfferUnitDto) => {
    if (disabled || unit.state !== 'available') return;

    if (selectedSet.has(unit.serial)) {
      setLimitHint(null);
      onChange(selectedSerials.filter((s) => s !== unit.serial));
      return;
    }

    if (maxSelectable <= 0) {
      setLimitHint('Purchase limit reached (0 remaining)');
      return;
    }

    if (selectedSerials.length >= maxSelectable) {
      if (maxSelectable === 1) {
        setLimitHint(null);
        onChange([unit.serial]);
      } else {
        setLimitHint(`Limit of ${maxSelectable} serials reached`);
      }
      return;
    }

    setLimitHint(null);
    const next = [...selectedSerials, unit.serial].sort((a, b) => a - b);
    onChange(next);
  };

  const handleCellKeyDown = (
    e: KeyboardEvent<HTMLButtonElement>,
    index: number,
    unit: OfferUnitDto,
  ) => {
    switch (e.key) {
      case 'ArrowRight':
        e.preventDefault();
        moveFocus(index + 1);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        moveFocus(index - 1);
        break;
      case 'ArrowDown':
        e.preventDefault();
        moveFocus(index + SERIAL_GRID_COLS);
        break;
      case 'ArrowUp':
        e.preventDefault();
        moveFocus(index - SERIAL_GRID_COLS);
        break;
      case 'Home':
        e.preventDefault();
        moveFocus(0);
        break;
      case 'End':
        e.preventDefault();
        moveFocus(units.length - 1);
        break;
      case 'PageDown':
        e.preventDefault();
        moveFocus(index + SERIAL_GRID_COLS * 5);
        break;
      case 'PageUp':
        e.preventDefault();
        moveFocus(index - SERIAL_GRID_COLS * 5);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        toggleUnit(unit);
        break;
      default:
        break;
    }
  };

  return (
    <Stack gap="xs">
      {/* Accessible multi-cue legend */}
      <Group gap="md" wrap="wrap">
        <Group gap={6}>
          <span
            aria-hidden="true"
            style={{
              width: 10,
              height: 10,
              borderRadius: 3,
              backgroundColor: '#131c2e',
              border: '1px solid #475569',
              display: 'inline-block',
            }}
          />
          <Text size="xs" c="dimmed">
            Available
          </Text>
        </Group>

        <Group gap={6}>
          <Check size={13} color="#fbbf24" aria-hidden="true" />
          <Text size="xs" c="gold.3" fw={600}>
            Selected
          </Text>
        </Group>

        <Group gap={6}>
          <Lock size={13} color="#d97706" aria-hidden="true" />
          <Text size="xs" c="dimmed">
            Reserved (others)
          </Text>
        </Group>

        <Group gap={6}>
          <UserCheck size={13} color="#22d3ee" aria-hidden="true" />
          <Text size="xs" c="cyan.3">
            Reserved (yours)
          </Text>
        </Group>

        <Group gap={6}>
          <X size={13} color="#64748b" aria-hidden="true" />
          <Text size="xs" c="dimmed" td="line-through">
            Sold
          </Text>
        </Group>
      </Group>

      <Box className="dv-serial-viewport">
        <div
          role="grid"
          aria-label="Numbered serial picker"
          aria-multiselectable="true"
          className="dv-serial-grid"
        >
          {rows.map((row) => (
            <div key={row.rowIndex} role="row" style={{ display: 'contents' }}>
              {row.cells.map(({ unit, index }) => {
                const isSelected = selectedSet.has(unit.serial);
                const cellState = isSelected ? 'selected' : unit.state;
                const isInteractive = unit.state === 'available' && !disabled;

                const stateDescription = isSelected
                  ? 'selected'
                  : unit.state === 'available'
                    ? 'available'
                    : unit.state === 'reserved_by_others'
                      ? 'reserved by others'
                      : unit.state === 'reserved_by_me'
                        ? 'reserved by you'
                        : 'sold';

                return (
                  <button
                    key={unit.serial}
                    ref={(el) => {
                      cellRefs.current[index] = el;
                    }}
                    type="button"
                    role="gridcell"
                    tabIndex={index === focusedIndex ? 0 : -1}
                    data-state={cellState}
                    aria-selected={isSelected}
                    aria-disabled={!isInteractive}
                    aria-label={`Serial #${unit.serial}, ${stateDescription}`}
                    onClick={() => {
                      setFocusedIndex(index);
                      toggleUnit(unit);
                    }}
                    onKeyDown={(e) => handleCellKeyDown(e, index, unit)}
                    className="dv-serial-cell"
                  >
                    <span>#{unit.serial}</span>
                    {isSelected ? (
                      <Check size={12} aria-hidden="true" />
                    ) : unit.state === 'reserved_by_others' ? (
                      <Lock size={11} aria-hidden="true" />
                    ) : unit.state === 'reserved_by_me' ? (
                      <UserCheck size={11} aria-hidden="true" />
                    ) : unit.state === 'sold' ? (
                      <X size={11} aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </Box>

      <Group justify="space-between" align="center" wrap="wrap" aria-live="polite">
        <Stack gap={2}>
          <Text
            size="xs"
            c={selectedSerials.length > 0 ? 'gold.3' : 'dimmed'}
            className="dv-tabular"
          >
            {selectedSerials.length > 0
              ? `${formatSerials(selectedSerials)} — ${selectedSerials.length} / ${maxSelectable} selected`
              : `No serials selected (up to ${maxSelectable})`}
          </Text>
          {limitHint ? (
            <Text size="xs" c="orange.4" fw={600}>
              {limitHint}
            </Text>
          ) : null}
        </Stack>

        {selectedSerials.length > 0 ? (
          <DvButton
            size="xs"
            dvVariant="ghost"
            disabled={disabled}
            onClick={() => {
              setLimitHint(null);
              onChange([]);
            }}
          >
            Clear selection
          </DvButton>
        ) : null}
      </Group>
    </Stack>
  );
}
