// Fake Vad (SPEC §3.3): energy-based, deterministic. Audio is judged in 10 ms windows; a window is speech when its
// peak reaches `threshold`. Speech ends after `minSilenceMs` of quiet; `speechEnd.atMs` is the end of the last
// speech window. Times are milliseconds from the start of the stream.
import type { Vad, VadEvent, VadStream } from '@fluister/core/contracts/index';

const WINDOW = 160; // 10 ms at 16 kHz

export interface FakeVadOptions {
  /** Peak sample value that counts as speech (default 1000, about −30 dBFS). */
  threshold?: number;
  /** Quiet needed to end speech (default 300 ms). */
  minSilenceMs?: number;
}

export class FakeVad implements Vad {
  readonly streams: FakeVadStream[] = [];

  constructor(private readonly options: FakeVadOptions = {}) {}

  async createStream(): Promise<VadStream> {
    const s = new FakeVadStream(this.options.threshold ?? 1000, this.options.minSilenceMs ?? 300);
    this.streams.push(s);
    return s;
  }
}

export class FakeVadStream implements VadStream {
  disposed = false;
  private pending: number[] = [];
  private windows = 0;
  private inSpeech = false;
  private lastSpeechEndMs = 0;

  constructor(
    private readonly threshold: number,
    private readonly minSilenceMs: number,
  ) {}

  push(samples: Int16Array): VadEvent[] {
    if (this.disposed) return [];
    const events: VadEvent[] = [];
    for (const s of samples) {
      this.pending.push(s);
      if (this.pending.length === WINDOW) events.push(...this.judge(this.pending));
    }
    return events;
  }

  flush(): VadEvent[] {
    if (this.disposed) return [];
    const events = this.pending.length > 0 ? this.judge(this.pending) : [];
    if (this.inSpeech) {
      this.inSpeech = false;
      events.push({ kind: 'speechEnd', atMs: this.lastSpeechEndMs });
    }
    return events;
  }

  dispose(): void {
    this.disposed = true;
    this.pending = [];
  }

  private judge(window: number[]): VadEvent[] {
    const startMs = this.windows * 10;
    const endMs = startMs + (window.length / WINDOW) * 10;
    this.windows++;
    let peak = 0;
    for (const s of window) peak = Math.max(peak, Math.abs(s));
    this.pending = [];
    if (peak >= this.threshold) {
      this.lastSpeechEndMs = endMs;
      if (!this.inSpeech) {
        this.inSpeech = true;
        return [{ kind: 'speechStart', atMs: startMs }];
      }
      return [];
    }
    if (this.inSpeech && endMs - this.lastSpeechEndMs >= this.minSilenceMs) {
      this.inSpeech = false;
      return [{ kind: 'speechEnd', atMs: this.lastSpeechEndMs }];
    }
    return [];
  }
}
