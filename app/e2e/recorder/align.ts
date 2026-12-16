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

/** How many voiced blocks at each end may miss (150 ms): a 10 ms insert can spoil the one it lands in (#122). */
const END_BLOCKS = 3;

/**
 * Follows a fixture through a recording in 50 ms blocks, for the recorder e2e tests. Each voiced block of the fixture
 * is found near the previous block's position, so silence Chromium inserts when its capture FIFO runs dry (whole 10 ms
 * buffers, seen under load: #101) or audio that went missing shows up as a step in the lag instead of spoiling the
 * comparison.
 * - `matched`: the share of voiced blocks that correlate above 0.9 where they were found.
 * - `firstMatched` / `lastMatched`: whether one of the first / last three voiced blocks was found (an insert may spoil
 *   the block it lands in; more missing at an end means audio was lost there).
 * - `lengthError`: how far the fixture's length in the recording differs from the fixture, in samples: the largest
 *   lag change from the first block found to any other, plus any speech missing before the first or after the last one
 *   (where the speech starts and ends in the recording, against the fixture). A step in the lag counts whether audio
 *   was inserted or lost, even when a later step undoes it; audio missing at the ends counts through the second term.
 */
export function matchFixture(
  recording: Int16Array,
  fixture: Int16Array,
  rate = 16_000,
): { matched: number; lengthError: number; blocks: number; firstMatched: boolean; lastMatched: boolean } {
  const voicedAt: number[] = [];
  for (let k = 0; k + BLOCK <= fixture.length; k += BLOCK) if (voiced(fixture, k, BLOCK)) voicedAt.push(k);
  let lag = findOffset(recording, fixture, 3 * rate, rate);
  const found: { i: number; k: number; lag: number }[] = [];
  voicedAt.forEach((k, i) => {
    // Where the previous block was found, give or take a few samples; only if the block is not there, the wide search.
    let [best, bestLag] = search(recording, fixture, k, lag - 3, lag + 3, 1);
    if (best <= 0.95) {
      const [, wideLag] = search(recording, fixture, k, lag - STEP, lag + STEP, 2);
      [best, bestLag] = search(recording, fixture, k, wideLag - 2, wideLag + 2, 1);
    }
    if (best > 0.9) {
      lag = bestLag;
      found.push({ i, k, lag: bestLag });
    }
  });
  const blocks = voicedAt.length;
  const first = found[0];
  const last = found.at(-1);
  if (first === undefined || last === undefined) {
    return { matched: 0, lengthError: Infinity, blocks, firstMatched: false, lastMatched: false };
  }
  return {
    matched: found.length / blocks,
    lengthError:
      Math.max(...found.map((f) => Math.abs(f.lag - first.lag))) +
      lostAtStart(recording, fixture, first) +
      lostAtEnd(recording, fixture, last),
    blocks,
    firstMatched: first.i < END_BLOCKS,
    lastMatched: last.i >= blocks - END_BLOCKS,
  };
}

/** Speech counts as starting/ending where it first/last passes 5 % of the fixture's peak (scaled to the recording). */
const LOUD = 0.05;

function peak(samples: Int16Array): number {
  let m = 0;
  for (const v of samples) m = Math.max(m, Math.abs(v));
  return m;
}

function rms(samples: Int16Array, at: number, n: number): number {
  let v = 0;
  for (let i = 0; i < n; i++) v += samples[at + i]! ** 2;
  return Math.sqrt(v / n);
}

/** The recording's loudness threshold: the fixture's, scaled by how loud block `b` is in the recording. */
function threshold(recording: Int16Array, fixture: Int16Array, b: { k: number; lag: number }): number {
  return LOUD * peak(fixture) * (rms(recording, b.k + b.lag, BLOCK) / rms(fixture, b.k, BLOCK));
}

/** Samples of speech missing before the first block found: where the speech starts in the recording, against the fixture. */
function lostAtStart(recording: Int16Array, fixture: Int16Array, first: { k: number; lag: number }): number {
  const t = LOUD * peak(fixture);
  let f0 = 0;
  while (f0 < fixture.length && Math.abs(fixture[f0]!) <= t) f0++;
  const expected = f0 + first.lag; // where the fixture's speech starts if nothing before `first` was lost
  const tr = threshold(recording, fixture, first);
  let o = Math.max(0, expected - STEP);
  while (o < recording.length && Math.abs(recording[o]!) <= tr) o++;
  return Math.max(0, o - expected);
}

/** Samples of speech missing after the last block found: where the speech ends in the recording, against the fixture. */
function lostAtEnd(recording: Int16Array, fixture: Int16Array, last: { k: number; lag: number }): number {
  const t = LOUD * peak(fixture);
  let fe = fixture.length - 1;
  while (fe > 0 && Math.abs(fixture[fe]!) <= t) fe--;
  const expected = fe + last.lag; // where the fixture's speech ends if nothing after `last` was lost
  const tr = threshold(recording, fixture, last);
  let o = Math.min(recording.length - 1, expected + STEP);
  while (o > 0 && Math.abs(recording[o]!) <= tr) o--;
  return Math.max(0, expected - o);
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
