// Domain code reads time only through Clock, once per unit of work.
export interface Clock {
  now(): Date;
  offsetMs(): number;
}

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }

  offsetMs(): number {
    return 0;
  }
}

export class ControllableClock implements Clock {
  private _offsetMs = 0;

  now(): Date {
    return new Date(Date.now() + this._offsetMs);
  }

  offsetMs(): number {
    return this._offsetMs;
  }

  advance(ms: number): void {
    if (!Number.isSafeInteger(ms) || ms <= 0) {
      throw new RangeError('advance(ms) requires a positive safe integer');
    }
    this._offsetMs += ms;
  }

  reset(): void {
    this._offsetMs = 0;
  }
}
