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
