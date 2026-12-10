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

/** The current dictation's samples. Grows by doubling; `clear()` zeroes and drops them. */
export class SampleBuffer {
  private data = new Int16Array(0);
  private used = 0;
  private peakAbs = 0;

  get length(): number {
    return this.used;
  }

  /** Largest absolute sample value seen. */
  get peak(): number {
    return this.peakAbs;
  }

  append(samples: Int16Array): void {
    if (samples.length === 0) return;
    const need = this.used + samples.length;
    if (need > this.data.length) {
      const next = new Int16Array(Math.max(need, this.data.length * 2, SAMPLE_RATE));
      next.set(this.data.subarray(0, this.used));
      this.data.fill(0);
      this.data = next;
    }
    this.data.set(samples, this.used);
    this.used = need;
    for (const s of samples) {
      const a = s < 0 ? -s : s;
      if (a > this.peakAbs) this.peakAbs = a;
    }
  }

  /** A copy of `[start, end)`, clamped to what is there. */
  slice(start: number, end: number): Int16Array {
    const a = clamp(start, 0, this.used);
    const b = clamp(end, a, this.used);
    return this.data.slice(a, b);
  }

  /** A view (no copy) of `[start, end)`; valid until the next append or clear. */
  view(start: number, end: number): Int16Array {
    const a = clamp(start, 0, this.used);
    return this.data.subarray(a, clamp(end, a, this.used));
  }

  clear(): void {
    this.data.fill(0);
    this.data = new Int16Array(0);
    this.used = 0;
    this.peakAbs = 0;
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

/**
 * Live segmentation off (§4.4.2 step 3): the whole recording with every silence (outside the padded speech regions)
 * longer than `maxSilence` shortened to `maxSilence`. The kept part of a long silence is taken from its middle, so
 * the padding around speech stays whole.
 */
export function shortenSilences(samples: Int16Array, speech: readonly Range[], maxSilence: number): Int16Array {
  const keep: Range[] = [];
  let pos = 0;
  const silence = (start: number, end: number) => {
    if (end - start <= maxSilence) keep.push({ start, end });
    else {
      const mid = start + Math.floor((end - start - maxSilence) / 2);
      keep.push({ start: mid, end: mid + maxSilence });
    }
  };
  for (const r of speech) {
    if (r.start > pos) silence(pos, r.start);
    keep.push({ start: Math.max(r.start, pos), end: r.end });
    pos = Math.max(pos, r.end);
  }
  if (pos < samples.length) silence(pos, samples.length);
  let size = 0;
  for (const k of keep) size += Math.max(0, k.end - k.start);
  const out = new Int16Array(size);
  let at = 0;
  for (const k of keep) {
    if (k.end <= k.start) continue;
    out.set(samples.subarray(k.start, k.end), at);
    at += k.end - k.start;
  }
  return out;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
