import { Text, type TextProps } from '@mantine/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatRemainingDuration } from './DvFormat.js';

export interface DvCountdownProps extends Omit<TextProps, 'children'> {
  targetIso: string;
  serverTimeIso: string;
  prefix?: string;
  elapsedLabel?: string;
  onElapsed?: () => void;
}

export function DvCountdown({
  targetIso,
  serverTimeIso,
  prefix,
  elapsedLabel = '00:00',
  onElapsed,
  className,
  ...rest
}: DvCountdownProps) {
  const offsetMs = useMemo(() => {
    const serverMs = Date.parse(serverTimeIso);
    return Number.isFinite(serverMs) ? serverMs - Date.now() : 0;
  }, [serverTimeIso]);

  const targetMs = useMemo(() => Date.parse(targetIso), [targetIso]);

  const computeRemaining = () => {
    if (!Number.isFinite(targetMs)) return 0;
    const adjustedNow = Date.now() + offsetMs;
    return Math.max(0, targetMs - adjustedNow);
  };

  const [remainingMs, setRemainingMs] = useState<number>(computeRemaining);
  const firedRef = useRef(false);
  const onElapsedRef = useRef(onElapsed);
  onElapsedRef.current = onElapsed;

  useEffect(() => {
    firedRef.current = false;
    const initial = computeRemaining();
    setRemainingMs(initial);
    if (initial <= 0) {
      if (!firedRef.current) {
        firedRef.current = true;
        onElapsedRef.current?.();
      }
      return;
    }

    const timer = window.setInterval(() => {
      const next = computeRemaining();
      setRemainingMs(next);
      if (next <= 0 && !firedRef.current) {
        firedRef.current = true;
        onElapsedRef.current?.();
        window.clearInterval(timer);
      }
    }, 500);

    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetMs, offsetMs]);

  const formatted = remainingMs > 0 ? formatRemainingDuration(remainingMs) : elapsedLabel;

  return (
    <Text
      component="span"
      className={['dv-tabular dv-mono', className ?? ''].filter(Boolean).join(' ')}
      {...rest}
    >
      {prefix ? `${prefix} ` : ''}
      {formatted}
    </Text>
  );
}
