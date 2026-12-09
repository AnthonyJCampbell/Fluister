// Clock fake: time moves only when a test calls advance(). Timers fire in time order, ties in creation order.
import type { Clock } from '../ports';

interface Timer {
  id: number;
  at: number;
  fn: () => void;
}

export class FakeClock implements Clock {
  private t: number;
  private seq = 0;
  private timers: Timer[] = [];

  constructor(start = 0) {
    this.t = start;
  }

  now(): number {
    return this.t;
  }

  setTimeout(fn: () => void, ms: number): () => void {
    const timer: Timer = { id: this.seq++, at: this.t + Math.max(0, ms), fn };
    this.timers.push(timer);
    return () => {
      this.timers = this.timers.filter((x) => x !== timer);
    };
  }

  /** Moves time forward by `ms`, firing every timer that falls due (including ones those timers set). */
  advance(ms: number): void {
    const end = this.t + Math.max(0, ms);
    for (;;) {
      const next = this.nextDue(end);
      if (next === undefined) break;
      this.timers = this.timers.filter((x) => x !== next);
      this.t = next.at;
      next.fn();
    }
    this.t = end;
  }

  /** Fires timers until none is left (or `limit` timers fired), moving time to each one. */
  runAll(limit = 10_000): void {
    for (let i = 0; i < limit && this.timers.length > 0; i++) {
      const next = this.nextDue(Infinity);
      if (next === undefined) break;
      this.advance(next.at - this.t);
    }
  }

  /** How many timers are waiting. */
  pending(): number {
    return this.timers.length;
  }

  private nextDue(until: number): Timer | undefined {
    let best: Timer | undefined;
    for (const x of this.timers) {
      if (x.at > until) continue;
      if (best === undefined || x.at < best.at || (x.at === best.at && x.id < best.id)) best = x;
    }
    return best;
  }
}
