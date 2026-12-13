// Finds a fixture inside a recording made with Chromium's fake capture device, for recorder.e2e.ts.
// The device plays the file once (%noloop) after a short lead-in, through Chromium's resampling, so the recording is
// the fixture at some offset, not byte for byte: alignment is by cross-correlation, comparison by correlation.

function dot(a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number, n: number, step = 1): number {
  let s = 0;
  for (let i = 0; i < n; i += step) s += a[ao + i]! * b[bo + i]!;
  return s;
}

/** Pearson correlation of two equal-length windows. */
export function correlation(a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number, n: number): number {
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[ao + i]!;
    mb += b[bo + i]!;
  }
  ma /= n;
  mb /= n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[ao + i]! - ma;
    const y = b[bo + i]! - mb;
    sab += x * y;
    saa += x * x;
    sbb += y * y;
  }
  return saa === 0 || sbb === 0 ? 0 : sab / Math.sqrt(saa * sbb);
}

/**
 * The offset in `recording` where `fixture` starts, searched in 0…maxOffset: a coarse pass on every 4th sample,
 * then every offset near the best one. Uses one second of the fixture from `probeAt`.
 */
export function findOffset(recording: Int16Array, fixture: Int16Array, maxOffset: number, probeAt = 16_000): number {
  const n = 16_000;
  const limit = Math.min(maxOffset, recording.length - probeAt - n);
  let best = 0;
  let bestScore = -Infinity;
  for (let off = 0; off <= limit; off += 4) {
    const s = dot(recording, off + probeAt, fixture, probeAt, n, 4);
    if (s > bestScore) {
      bestScore = s;
      best = off;
    }
  }
  let fine = best;
  bestScore = -Infinity;
  for (let off = Math.max(0, best - 8); off <= Math.min(limit, best + 8); off++) {
    const s = dot(recording, off + probeAt, fixture, probeAt, n);
    if (s > bestScore) {
      bestScore = s;
      fine = off;
    }
  }
  return fine;
}

/** Block length for matchFixture: 50 ms at 16 kHz. */
const BLOCK = 800;
/** How far one block's lag may move from the previous block's: 150 ms at 16 kHz, half again the length budget, so a
 * step that breaks the budget is still followed and reported in lengthError. */
const STEP = 2400;

/**
 * Follows a fixture through a recording in 50 ms blocks, for the recorder e2e tests. Each voiced block of the fixture
 * is found near the previous block's position, so silence Chromium inserts when its capture FIFO runs dry (whole 10 ms
 * buffers, seen under load: #101) or audio that went missing shows up as a step in the lag instead of spoiling the
 * comparison. `matched`: the share of voiced blocks that correlate above 0.9 where they were found. `lengthError`:
 * how far the fixture's length in the recording differs from the fixture, in samples (last voiced block's lag minus
 * the first one's), so inserted and lost audio both count against the length budget. The length only runs between the
 * first and last blocks that matched, so audio lost at either end would not show in it: `firstMatched` and
 * `lastMatched` say whether the fixture's first and last voiced blocks were found, and tests must assert both.
 */
export function matchFixture(
  recording: Int16Array,
  fixture: Int16Array,
  rate = 16_000,
): { matched: number; lengthError: number; blocks: number; firstMatched: boolean; lastMatched: boolean } {
  const start = findOffset(recording, fixture, 3 * rate, rate);
  let lag = start;
  let first: number | null = null;
  let last = start;
  let blocks = 0;
  let good = 0;
  let firstMatched = false;
  let lastMatched = false;
  for (let k = 0; k + BLOCK <= fixture.length; k += BLOCK) {
    if (!voiced(fixture, k, BLOCK)) continue;
    blocks++;
    // Where the previous block was found, give or take a few samples; only if the block is not there, the wide search.
    let [best, bestLag] = search(recording, fixture, k, lag - 3, lag + 3, 1);
    if (best <= 0.95) {
      const [, wideLag] = search(recording, fixture, k, lag - STEP, lag + STEP, 2);
      [best, bestLag] = search(recording, fixture, k, wideLag - 2, wideLag + 2, 1);
    }
    lastMatched = best > 0.9;
    if (blocks === 1) firstMatched = lastMatched;
    if (lastMatched) {
      good++;
      lag = bestLag;
      first ??= bestLag;
      last = bestLag;
    }
  }
  return {
    matched: blocks === 0 ? 0 : good / blocks,
    lengthError: Math.abs(last - (first ?? last)),
    blocks,
    firstMatched,
    lastMatched,
  };
}

/** The best correlation of fixture block `k` in `recording` for lags from..to (every `step`), and its lag. */
function search(
  recording: Int16Array,
  fixture: Int16Array,
  k: number,
  from: number,
  to: number,
  step: number,
): [number, number] {
  let best = -Infinity;
  let bestLag = from;
  for (let d = from; d <= to; d += step) {
    const o = k + d;
    if (o < 0 || o + BLOCK > recording.length) continue;
    const c = correlation(recording, o, fixture, k, BLOCK);
    if (c > best) {
      best = c;
      bestLag = d;
    }
  }
  return [best, bestLag];
}

/** Whether a block holds sound (speech), not the fixture's quiet gaps where correlation means little. */
function voiced(samples: Int16Array, at: number, n: number): boolean {
  let m = 0;
  for (let i = 0; i < n; i++) m += samples[at + i]!;
  m /= n;
  let v = 0;
  for (let i = 0; i < n; i++) v += (samples[at + i]! - m) ** 2;
  return Math.sqrt(v / n) >= 300;
}

/** Index of the last sample whose magnitude is above `threshold`, or -1. */
export function lastAbove(samples: Int16Array, threshold: number): number {
  for (let i = samples.length - 1; i >= 0; i--) if (Math.abs(samples[i]!) > threshold) return i;
  return -1;
}

/** Reads the PCM of a 16-bit mono WAV (the fixtures are 16 kHz mono). */
export function wavSamples(bytes: Uint8Array): { sampleRate: number; samples: Int16Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 12;
  let sampleRate = 0;
  while (p + 8 <= bytes.length) {
    const id = String.fromCharCode(...bytes.subarray(p, p + 4));
    const size = view.getUint32(p + 4, true);
    if (id === 'fmt ') sampleRate = view.getUint32(p + 12, true);
    if (id === 'data') {
      const samples = new Int16Array(size / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(p + 8 + i * 2, true);
      return { sampleRate, samples };
    }
    p += 8 + size + (size % 2);
  }
  throw new Error('no data chunk');
}
