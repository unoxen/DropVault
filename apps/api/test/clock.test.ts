import { afterEach, describe, expect, it, vi } from 'vitest';
import { ControllableClock, SystemClock } from '../src/clock.js';

describe('Clock', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('SystemClock has zero offset', () => {
    const clock = new SystemClock();
    expect(clock.offsetMs()).toBe(0);
    expect(clock.now()).toBeInstanceOf(Date);
  });

  it('ControllableClock advances, accumulates, and resets offset', () => {
    const frozen = new Date('2026-06-01T12:00:00.000Z');
    vi.useFakeTimers();
    vi.setSystemTime(frozen);

    const clock = new ControllableClock();
    expect(clock.offsetMs()).toBe(0);
    expect(clock.now().getTime()).toBe(frozen.getTime());

    clock.advance(60_000);
    expect(clock.offsetMs()).toBe(60_000);
    expect(clock.now().getTime()).toBe(frozen.getTime() + 60_000);

    clock.advance(30_000);
    expect(clock.offsetMs()).toBe(90_000);
    expect(clock.now().getTime()).toBe(frozen.getTime() + 90_000);

    clock.reset();
    expect(clock.offsetMs()).toBe(0);
    expect(clock.now().getTime()).toBe(frozen.getTime());
  });

  it.each([0, -1000, 1.5, Number.NaN])(
    'ControllableClock.advance(%s) throws RangeError',
    (invalidMs) => {
      const clock = new ControllableClock();
      expect(() => clock.advance(invalidMs)).toThrow(RangeError);
    },
  );
});
