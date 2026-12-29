// SPEC §4.4.2: the dictation's audio, in memory only (rule §2.3), and the sample-level helpers the pipeline needs.
// Positions are sample indexes at 16 kHz mono; `[start, end)` ranges throughout.

export const SAMPLE_RATE = 16_000;
export const SAMPLES_PER_MS = SAMPLE_RATE / 1000;

export const msToSamples = (ms: number): number => Math.round(ms * SAMPLES_PER_MS);
export const samplesToMs = (n: number): number => n / SAMPLES_PER_MS;

/** A speech region or a segment: `[start, end)` in samples. */
export interface Range {
  start: number;
  end: number;
}

/**
 * The current dictation's samples, by absolute position (sample 0 is the start of the recording). Held as the frames
 * that were appended, so audio the pipeline no longer needs can be released from the front (`dropBefore`) and memory
 * stays flat however long the dictation (D34). `clear()` zeroes and drops everything.
 */
export class SampleBuffer {
  private chunks: { start: number; data: Int16Array }[] = [];
  private used = 0;
  private first = 0;
  private peakAbs = 0;

  /** Samples appended since the start (the absolute end position), including any already dropped. */
  get length(): number {
    return this.used;
  }

  /** The first position still held; everything before it has been dropped. */
  get start(): number {
    return this.first;
  }

  /** Samples held in memory now. */
  get held(): number {
    return this.used - this.first;
  }

  /** Largest absolute sample value seen, including dropped samples. */
  get peak(): number {
    return this.peakAbs;
  }

  /** Appends a copy of `samples`. */
  append(samples: Int16Array): void {
    if (samples.length === 0) return;
    this.chunks.push({ start: this.used, data: samples.slice() });
    this.used += samples.length;
    for (const s of samples) {
      const a = s < 0 ? -s : s;
      if (a > this.peakAbs) this.peakAbs = a;
    }
  }

  /** A copy of `[start, end)`, clamped to what is held. */
  slice(start: number, end: number): Int16Array {
    const a = clamp(start, this.first, this.used);
    const b = clamp(end, a, this.used);
    const out = new Int16Array(b - a);
    for (let i = this.chunkAt(a); i < this.chunks.length; i++) {
      const c = this.chunks[i]!;
      if (c.start >= b) break;
      const from = Math.max(a, c.start);
      const to = Math.min(b, c.start + c.data.length);
      out.set(c.data.subarray(from - c.start, to - c.start), from - a);
    }
    return out;
  }

  /** `[start, end)`, clamped to what is held: a view (no copy) when it lies in one frame, else a copy. */
  view(start: number, end: number): Int16Array {
    const a = clamp(start, this.first, this.used);
    const b = clamp(end, a, this.used);
    const c = this.chunks[this.chunkAt(a)];
    if (c !== undefined && b <= c.start + c.data.length) return c.data.subarray(a - c.start, b - c.start);
    return this.slice(a, b);
  }

  /** Zeroes and releases everything before `pos`. */
  dropBefore(pos: number): void {
    const p = clamp(pos, this.first, this.used);
    if (p === this.first) return;
    let n = 0;
    while (n < this.chunks.length) {
      const c = this.chunks[n]!;
      const end = c.start + c.data.length;
      if (end <= p) {
        c.data.fill(0);
        n++;
        continue;
      }
      if (c.start < p) {
        // Keep only the part from `p` on, in a buffer of its own, so the dropped part is really freed.
        const keep = c.data.slice(p - c.start);
        c.data.fill(0);
        this.chunks[n] = { start: p, data: keep };
      }
      break;
    }
    this.chunks.splice(0, n);
    this.first = p;
  }

  clear(): void {
    for (const c of this.chunks) c.data.fill(0);
    this.chunks = [];
    this.used = 0;
    this.first = 0;
    this.peakAbs = 0;
  }

  /** Index of the chunk holding `pos` (or the first after it). */
  private chunkAt(pos: number): number {
    let lo = 0;
    let hi = this.chunks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const c = this.chunks[mid]!;
      if (c.start + c.data.length <= pos) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}

/** Peak in dBFS for an absolute sample value (0 → -Infinity). */
export function peakDbfs(peakAbs: number): number {
  return peakAbs <= 0 ? -Infinity : 20 * Math.log10(peakAbs / 32768);
}

/**
 * The centre of the quietest `window`-long stretch inside `[from, to)`, scanned in `step`s. Ties go to the latest
 * stretch, so the segment stays as long as it may. Energy is the sum of squares.
 */
export function quietestCut(samples: Int16Array, from: number, to: number, window: number, step: number): number {
  const a = clamp(from, 0, samples.length);
  const b = clamp(to, a, samples.length);
  if (b - a <= window) return Math.floor((a + b) / 2);
  let best = a;
  let bestEnergy = Infinity;
  for (let s = a; s + window <= b; s += step) {
    let e = 0;
    for (let i = s; i < s + window; i++) {
      const v = samples[i]!;
      e += v * v;
    }
    if (e <= bestEnergy) {
      bestEnergy = e;
      best = s;
    }
  }
  return best + Math.floor(window / 2);
}

/** Regions padded by `pad` on each side, clamped to `[0, total)`, overlapping ones merged. Input sorted by start. */
export function padRegions(regions: readonly Range[], pad: number, total: number): Range[] {
  const out: Range[] = [];
  for (const r of regions) {
    const start = clamp(r.start - pad, 0, total);
    const end = clamp(r.end + pad, start, total);
    if (end <= start) continue;
    const last = out[out.length - 1];
    if (last !== undefined && start <= last.end) last.end = Math.max(last.end, end);
    else out.push({ start, end });
  }
  return out;
}

/** Samples of `regions` that fall inside `[from, to)`. */
export function overlap(regions: readonly Range[], from: number, to: number): number {
  let n = 0;
  for (const r of regions) n += Math.max(0, Math.min(r.end, to) - Math.max(r.start, from));
  return n;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
