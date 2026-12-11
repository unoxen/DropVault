import { Box, Group, Popover, SimpleGrid, Stack, Text } from '@mantine/core';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { DvButton } from './ui/DvButton.js';

export interface DateTimeRangeValue {
  from?: string;
  to?: string;
}

export interface DateTimeRangeFilterProps {
  value: DateTimeRangeValue;
  onChange: (next: DateTimeRangeValue) => void;
  label?: string;
  dialogLabel?: string;
  emptyLabel?: string;
}

type Endpoint = 'from' | 'to';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTE_PRESETS = [0, 15, 30, 45] as const;

function parseIsoOrUndefined(iso?: string): Date | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms) : undefined;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatCompactLocal(d: Date): string {
  const month = new Intl.DateTimeFormat('en-US', { month: 'short' }).format(d);
  return `${month} ${d.getDate()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatDayAriaLabel(year: number, month: number, day: number): string {
  const d = new Date(year, month, day);
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(d);
}

function isSameLocalDay(a: Date | undefined, year: number, month: number, day: number): boolean {
  if (!a) return false;
  return a.getFullYear() === year && a.getMonth() === month && a.getDate() === day;
}

function dayStartMs(year: number, month: number, day: number): number {
  return new Date(year, month, day, 0, 0, 0, 0).getTime();
}

export function DateTimeRangeFilter({
  value,
  onChange,
  label = 'Opening time',
  dialogLabel = 'Opening time range',
  emptyLabel = 'Any opening time',
}: DateTimeRangeFilterProps) {
  const [opened, setOpened] = useState(false);
  const [activeEndpoint, setActiveEndpoint] = useState<Endpoint>('from');

  const [draftFrom, setDraftFrom] = useState<Date | undefined>(() =>
    parseIsoOrUndefined(value.from),
  );
  const [draftTo, setDraftTo] = useState<Date | undefined>(() => parseIsoOrUndefined(value.to));

  const [viewYear, setViewYear] = useState<number>(() => {
    const base = parseIsoOrUndefined(value.from) ?? parseIsoOrUndefined(value.to) ?? new Date();
    return base.getFullYear();
  });
  const [viewMonth, setViewMonth] = useState<number>(() => {
    const base = parseIsoOrUndefined(value.from) ?? parseIsoOrUndefined(value.to) ?? new Date();
    return base.getMonth();
  });

  useEffect(() => {
    if (!opened) {
      setDraftFrom(parseIsoOrUndefined(value.from));
      setDraftTo(parseIsoOrUndefined(value.to));
    }
  }, [value.from, value.to, opened]);

  const handleToggleOpen = () => {
    setOpened((prev) => {
      const next = !prev;
      if (next) {
        const f = parseIsoOrUndefined(value.from);
        const t = parseIsoOrUndefined(value.to);
        setDraftFrom(f);
        setDraftTo(t);
        setActiveEndpoint('from');
        const anchor = f ?? t ?? new Date();
        setViewYear(anchor.getFullYear());
        setViewMonth(anchor.getMonth());
      }
      return next;
    });
  };

  const switchEndpoint = (endpoint: Endpoint) => {
    setActiveEndpoint(endpoint);
    const target = endpoint === 'from' ? draftFrom : draftTo;
    if (target) {
      setViewYear(target.getFullYear());
      setViewMonth(target.getMonth());
    }
  };

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ day: number | null; key: string }> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ day: null, key: `empty-${i}` });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push({ day, key: `day-${day}` });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const monthTitle = useMemo(() => {
    return new Intl.DateTimeFormat('en-US', {
      month: 'long',
      year: 'numeric',
    }).format(new Date(viewYear, viewMonth, 1));
  }, [viewYear, viewMonth]);

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const activeDate = activeEndpoint === 'from' ? draftFrom : draftTo;

  const updateActiveDate = (updater: (base: Date) => Date) => {
    const maxDayInView = new Date(viewYear, viewMonth + 1, 0).getDate();
    const fallbackDay = Math.min(new Date().getDate(), maxDayInView);
    if (activeEndpoint === 'from') {
      const base = draftFrom ?? new Date(viewYear, viewMonth, fallbackDay, 0, 0, 0, 0);
      setDraftFrom(updater(new Date(base.getTime())));
    } else {
      const base = draftTo ?? draftFrom ?? new Date(viewYear, viewMonth, fallbackDay, 23, 59, 0, 0);
      setDraftTo(updater(new Date(base.getTime())));
    }
  };

  const handleSelectDay = (day: number) => {
    if (activeEndpoint === 'from') {
      const prev = draftFrom;
      const next = new Date(
        viewYear,
        viewMonth,
        day,
        prev ? prev.getHours() : 0,
        prev ? prev.getMinutes() : 0,
        0,
        0,
      );
      setDraftFrom(next);
      if (!draftTo) {
        setActiveEndpoint('to');
      }
    } else {
      const prev = draftTo;
      const next = new Date(
        viewYear,
        viewMonth,
        day,
        prev ? prev.getHours() : 23,
        prev ? prev.getMinutes() : 59,
        0,
        0,
      );
      setDraftTo(next);
    }
  };

  const handleSelectHour = (hour: number) => {
    updateActiveDate((d) => {
      d.setHours(hour);
      d.setSeconds(0, 0);
      return d;
    });
  };

  const handleSelectMinute = (minute: number) => {
    updateActiveDate((d) => {
      d.setMinutes(minute);
      d.setSeconds(0, 0);
      return d;
    });
  };

  const handleStepMinute = (delta: number) => {
    updateActiveDate((d) => {
      const nextMinute = (d.getMinutes() + delta + 60) % 60;
      d.setMinutes(nextMinute);
      d.setSeconds(0, 0);
      return d;
    });
  };

  const applyPreset = (durationMs: number) => {
    const start = new Date();
    start.setSeconds(0, 0);
    const end = new Date(start.getTime() + durationMs);
    setDraftFrom(start);
    setDraftTo(end);
    setViewYear(start.getFullYear());
    setViewMonth(start.getMonth());
  };

  const isInvalidRange =
    draftFrom !== undefined && draftTo !== undefined && draftFrom.getTime() > draftTo.getTime();

  const handleApply = () => {
    if (isInvalidRange) return;
    onChange({
      ...(draftFrom ? { from: draftFrom.toISOString() } : {}),
      ...(draftTo ? { to: draftTo.toISOString() } : {}),
    });
    setOpened(false);
  };

  const handleClear = () => {
    setDraftFrom(undefined);
    setDraftTo(undefined);
    onChange({});
    setOpened(false);
  };

  const committedFrom = parseIsoOrUndefined(value.from);
  const committedTo = parseIsoOrUndefined(value.to);
  const hasCommitted = Boolean(committedFrom || committedTo);

  const triggerText = useMemo(() => {
    if (committedFrom && committedTo) {
      return `${formatCompactLocal(committedFrom)} → ${formatCompactLocal(committedTo)}`;
    }
    if (committedFrom) {
      return `From ${formatCompactLocal(committedFrom)}`;
    }
    if (committedTo) {
      return `Until ${formatCompactLocal(committedTo)}`;
    }
    return emptyLabel;
  }, [committedFrom, committedTo, emptyLabel]);

  const fromDayStart = draftFrom
    ? dayStartMs(draftFrom.getFullYear(), draftFrom.getMonth(), draftFrom.getDate())
    : null;
  const toDayStart = draftTo
    ? dayStartMs(draftTo.getFullYear(), draftTo.getMonth(), draftTo.getDate())
    : null;

  return (
    <Box>
      <Text size="sm" fw={500} c="#cbd5e1" mb={4}>
        {label}
      </Text>
      <Group gap={4} wrap="nowrap">
        <Popover
          opened={opened}
          onChange={setOpened}
          position="bottom-start"
          shadow="xl"
          withinPortal={true}
          zIndex={300}
          withRoles={false}
          hideDetached={false}
          transitionProps={{ duration: 0 }}
          closeOnEscape
          closeOnClickOutside
        >
          <Popover.Target>
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={opened}
              onClick={handleToggleOpen}
              style={{
                flex: 1,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                minHeight: 36,
                padding: '0 12px',
                borderRadius: 8,
                border: hasCommitted ? '1px solid #fbbf24' : '1px solid #28354d',
                backgroundColor: '#0f172a',
                color: hasCommitted ? '#fef3c7' : '#94a3b8',
                fontSize: 13,
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <Calendar size={15} color={hasCommitted ? '#fbbf24' : '#94a3b8'} />
              <span
                className="dv-tabular"
                style={{
                  flex: 1,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {triggerText}
              </span>
            </button>
          </Popover.Target>

          <Popover.Dropdown
            role="dialog"
            aria-label={dialogLabel}
            p="md"
            style={{ width: 'min(94vw, 560px)', zIndex: 300 }}
          >
            <Stack gap="sm">
              {/* Endpoint switcher */}
              <SimpleGrid cols={2} spacing="xs">
                <button
                  type="button"
                  aria-pressed={activeEndpoint === 'from'}
                  onClick={() => switchEndpoint('from')}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: activeEndpoint === 'from' ? '1px solid #fbbf24' : '1px solid #28354d',
                    backgroundColor:
                      activeEndpoint === 'from' ? 'rgba(251, 191, 36, 0.12)' : '#0f172a',
                    color: '#f8fafc',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  <Text size="xs" c="dimmed" fw={600}>
                    From (start)
                  </Text>
                  <Text size="sm" fw={600} className="dv-tabular">
                    {draftFrom ? formatCompactLocal(draftFrom) : 'Not set'}
                  </Text>
                </button>

                <button
                  type="button"
                  aria-pressed={activeEndpoint === 'to'}
                  onClick={() => switchEndpoint('to')}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: activeEndpoint === 'to' ? '1px solid #22d3ee' : '1px solid #28354d',
                    backgroundColor:
                      activeEndpoint === 'to' ? 'rgba(34, 211, 238, 0.12)' : '#0f172a',
                    color: '#f8fafc',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  <Text size="xs" c="dimmed" fw={600}>
                    To (end)
                  </Text>
                  <Text size="sm" fw={600} className="dv-tabular">
                    {draftTo ? formatCompactLocal(draftTo) : 'Not set'}
                  </Text>
                </button>
              </SimpleGrid>

              {/* Quick presets */}
              <Group gap={6} wrap="wrap">
                <Text size="xs" c="dimmed">
                  Presets:
                </Text>
                {[
                  { label: 'Next 15m', ms: 15 * 60_000 },
                  { label: 'Next 1h', ms: 60 * 60_000 },
                  { label: 'Next 24h', ms: 24 * 60 * 60_000 },
                  { label: 'Next 7d', ms: 7 * 24 * 60 * 60_000 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyPreset(preset.ms)}
                    style={{
                      padding: '3px 8px',
                      borderRadius: 6,
                      border: '1px solid #28354d',
                      backgroundColor: '#1a2335',
                      color: '#cbd5e1',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </Group>

              {/* Unified calendar + time picker */}
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                {/* Calendar panel */}
                <Box
                  p="xs"
                  style={{
                    border: '1px solid #1e293b',
                    borderRadius: 8,
                    backgroundColor: '#0b1120',
                  }}
                >
                  <Group justify="space-between" mb="xs">
                    <button
                      type="button"
                      aria-label="Previous month"
                      onClick={() => shiftMonth(-1)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 28,
                        height: 28,
                        borderRadius: 6,
                        border: '1px solid #28354d',
                        backgroundColor: '#131c2e',
                        color: '#e2e8f0',
                        cursor: 'pointer',
                      }}
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <Text size="sm" fw={600} c="white">
                      {monthTitle}
                    </Text>
                    <button
                      type="button"
                      aria-label="Next month"
                      onClick={() => shiftMonth(1)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 28,
                        height: 28,
                        borderRadius: 6,
                        border: '1px solid #28354d',
                        backgroundColor: '#131c2e',
                        color: '#e2e8f0',
                        cursor: 'pointer',
                      }}
                    >
                      <ChevronRight size={15} />
                    </button>
                  </Group>

                  <Box
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                      gap: 4,
                      textAlign: 'center',
                    }}
                  >
                    {WEEKDAYS.map((wd) => (
                      <Text key={wd} size="xs" c="dimmed" fw={600} py={2}>
                        {wd}
                      </Text>
                    ))}

                    {calendarCells.map((cell) => {
                      if (cell.day === null) {
                        return <span key={cell.key} />;
                      }
                      const day = cell.day;
                      const isStart = isSameLocalDay(draftFrom, viewYear, viewMonth, day);
                      const isEnd = isSameLocalDay(draftTo, viewYear, viewMonth, day);
                      const cellDayMs = dayStartMs(viewYear, viewMonth, day);
                      const inRange =
                        fromDayStart !== null &&
                        toDayStart !== null &&
                        cellDayMs > fromDayStart &&
                        cellDayMs < toDayStart;

                      const bg = isStart
                        ? '#fbbf24'
                        : isEnd
                          ? '#22d3ee'
                          : inRange
                            ? 'rgba(251, 191, 36, 0.16)'
                            : 'transparent';
                      const fg = isStart || isEnd ? '#090d16' : '#e2e8f0';

                      return (
                        <button
                          key={cell.key}
                          type="button"
                          aria-label={formatDayAriaLabel(viewYear, viewMonth, day)}
                          aria-pressed={isStart || isEnd}
                          data-date={`${viewYear}-${pad2(viewMonth + 1)}-${pad2(day)}`}
                          onClick={() => handleSelectDay(day)}
                          className="dv-tabular"
                          style={{
                            height: 30,
                            borderRadius: 6,
                            border:
                              isStart || isEnd ? '1px solid transparent' : '1px solid #1e293b',
                            backgroundColor: bg,
                            color: fg,
                            fontSize: 12,
                            fontWeight: isStart || isEnd ? 700 : 500,
                            cursor: 'pointer',
                          }}
                        >
                          {day}
                        </button>
                      );
                    })}
                  </Box>
                </Box>

                {/* Integrated time picker for active endpoint */}
                <Box
                  p="xs"
                  style={{
                    border: '1px solid #1e293b',
                    borderRadius: 8,
                    backgroundColor: '#0b1120',
                  }}
                >
                  <Group justify="space-between" mb={6}>
                    <Group gap={6}>
                      <Clock size={14} color="#fbbf24" />
                      <Text size="xs" fw={600} c="white">
                        {activeEndpoint === 'from' ? 'From time' : 'To time'}
                      </Text>
                    </Group>
                    <Text size="sm" fw={700} className="dv-tabular dv-mono" c="gold.3">
                      {activeDate
                        ? `${pad2(activeDate.getHours())}:${pad2(activeDate.getMinutes())}`
                        : '--:--'}
                    </Text>
                  </Group>

                  <Text size="xs" c="dimmed" mb={4}>
                    Hour
                  </Text>
                  <Box
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
                      gap: 4,
                      marginBottom: 8,
                    }}
                  >
                    {HOURS.map((h) => {
                      const selected = activeDate?.getHours() === h;
                      return (
                        <button
                          key={h}
                          type="button"
                          aria-label={`${activeEndpoint === 'from' ? 'From' : 'To'} hour ${pad2(h)}`}
                          aria-pressed={selected}
                          onClick={() => handleSelectHour(h)}
                          className="dv-tabular dv-mono"
                          style={{
                            height: 26,
                            borderRadius: 5,
                            border: selected ? '1px solid #fbbf24' : '1px solid #1e293b',
                            backgroundColor: selected ? '#fbbf24' : '#131c2e',
                            color: selected ? '#090d16' : '#cbd5e1',
                            fontSize: 11,
                            fontWeight: selected ? 700 : 500,
                            cursor: 'pointer',
                          }}
                        >
                          {pad2(h)}
                        </button>
                      );
                    })}
                  </Box>

                  <Group justify="space-between" mb={4}>
                    <Text size="xs" c="dimmed">
                      Minute
                    </Text>
                    <Group gap={4}>
                      <button
                        type="button"
                        aria-label="Decrease minute"
                        onClick={() => handleStepMinute(-1)}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 4,
                          border: '1px solid #28354d',
                          backgroundColor: '#131c2e',
                          color: '#cbd5e1',
                          fontSize: 11,
                          cursor: 'pointer',
                        }}
                      >
                        -1m
                      </button>
                      <button
                        type="button"
                        aria-label="Increase minute"
                        onClick={() => handleStepMinute(1)}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 4,
                          border: '1px solid #28354d',
                          backgroundColor: '#131c2e',
                          color: '#cbd5e1',
                          fontSize: 11,
                          cursor: 'pointer',
                        }}
                      >
                        +1m
                      </button>
                    </Group>
                  </Group>

                  <Box
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                      gap: 4,
                    }}
                  >
                    {MINUTE_PRESETS.map((m) => {
                      const selected = activeDate?.getMinutes() === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          aria-label={`${activeEndpoint === 'from' ? 'From' : 'To'} minute ${pad2(m)}`}
                          aria-pressed={selected}
                          onClick={() => handleSelectMinute(m)}
                          className="dv-tabular dv-mono"
                          style={{
                            height: 28,
                            borderRadius: 5,
                            border: selected ? '1px solid #22d3ee' : '1px solid #1e293b',
                            backgroundColor: selected ? '#22d3ee' : '#131c2e',
                            color: selected ? '#090d16' : '#cbd5e1',
                            fontSize: 12,
                            fontWeight: selected ? 700 : 500,
                            cursor: 'pointer',
                          }}
                        >
                          :{pad2(m)}
                        </button>
                      );
                    })}
                  </Box>
                </Box>
              </SimpleGrid>

              {isInvalidRange ? (
                <Text role="alert" size="xs" c="red.4" fw={600}>
                  End time must be after start time.
                </Text>
              ) : null}

              <Group justify="space-between" pt={4}>
                <DvButton size="xs" dvVariant="ghost" onClick={handleClear}>
                  Clear
                </DvButton>
                <Group gap="xs">
                  <DvButton size="xs" dvVariant="secondary" onClick={() => setOpened(false)}>
                    Cancel
                  </DvButton>
                  <DvButton
                    size="xs"
                    dvVariant="primary"
                    disabled={isInvalidRange}
                    onClick={handleApply}
                  >
                    Apply
                  </DvButton>
                </Group>
              </Group>
            </Stack>
          </Popover.Dropdown>
        </Popover>
        {hasCommitted ? (
          <button
            type="button"
            aria-label="Clear opening time filter"
            onClick={handleClear}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 34,
              height: 36,
              borderRadius: 8,
              border: '1px solid #28354d',
              backgroundColor: '#0f172a',
              color: '#cbd5e1',
              cursor: 'pointer',
            }}
          >
            <X size={14} />
          </button>
        ) : null}
      </Group>
    </Box>
  );
}
