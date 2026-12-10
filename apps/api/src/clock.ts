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
