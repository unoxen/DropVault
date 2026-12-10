import { describe, expect, it } from 'vitest';
import { ControllableClock, SystemClock } from '../src/clock.js';

describe('Clock', () => {
  it('SystemClock has zero offset', () => {
    const clock = new SystemClock();
    expect(clock.offsetMs()).toBe(0);
    expect(clock.now()).toBeInstanceOf(Date);
  });

  it('ControllableClock advances, accumulates, and resets offset', () => {
    const clock = new ControllableClock();
    expect(clock.offsetMs()).toBe(0);

    const t0 = Date.now();
    clock.advance(60_000);
    expect(clock.offsetMs()).toBe(60_000);
    expect(clock.now().getTime()).toBeGreaterThanOrEqual(t0 + 60_000);

    clock.advance(30_000);
    expect(clock.offsetMs()).toBe(90_000);
    expect(clock.now().getTime()).toBeGreaterThanOrEqual(t0 + 90_000);

    clock.reset();
    expect(clock.offsetMs()).toBe(0);
  });

  it.each([0, -1000, 1.5, Number.NaN])(
    'ControllableClock.advance(%s) throws RangeError',
    (invalidMs) => {
      const clock = new ControllableClock();
      expect(() => clock.advance(invalidMs)).toThrow(RangeError);
    },
  );
});
