// S14b (#75, SPEC §4.3): the fallback resampler, used only when the AudioContext does not run at 16 kHz. A tone keeps
// its frequency, energy above 8 kHz (which would alias into the speech band) is at least 40 dB down, and frames keep
// their 100 ms cadence and sample count within ±100 ms. The 16 kHz path is unchanged, bit for bit.
import { describe, expect, it } from 'vitest';
import { FRAME_SAMPLES, SAMPLE_RATE, floatToInt16 } from './pcm';
import type { FromWorklet } from './protocol';
import { Resampler } from './resample';
import { PcmCore } from './worklet-core';

const RATES = [44_100, 48_000] as const;

function tone(rate: number, hz: number, seconds: number, amplitude = 0.5): Float32Array {
  const out = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < out.length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / rate);
  return out;
}

/** Runs a signal through a resampler in 128-sample render quanta, then flushes. */
function resampleAll(input: Float32Array, rate: number): Float32Array {
  const parts: Float32Array[] = [];
  const r = new Resampler(rate, (b) => parts.push(b.slice()));
  for (let i = 0; i < input.length; i += 128) r.push(input.subarray(i, Math.min(input.length, i + 128)));
  r.flush();
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const rms = (x: Float32Array, from = 0, to = x.length): number => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
};
const db = (ratio: number) => 20 * Math.log10(ratio);

/** Amplitude of the `hz` component (single-bin DFT over the middle of the signal, away from the edges). */
function component(x: Float32Array, rate: number, hz: number): number {
  const from = Math.floor(x.length * 0.1);
  const to = Math.floor(x.length * 0.9);
  let re = 0;
  let im = 0;
  for (let i = from; i < to; i++) {
    re += x[i]! * Math.cos((2 * Math.PI * hz * i) / rate);
    im += x[i]! * Math.sin((2 * Math.PI * hz * i) / rate);
  }
  return (2 * Math.hypot(re, im)) / (to - from);
}

/** Zero crossings per second over the middle of the signal: twice the frequency of a pure tone. */
function frequency(x: Float32Array, rate: number): number {
  const from = Math.floor(x.length * 0.1);
  const to = Math.floor(x.length * 0.9);
  let crossings = 0;
  for (let i = from + 1; i < to; i++) if (x[i - 1]! < 0 !== x[i]! < 0) crossings++;
  return (crossings * rate) / (2 * (to - from));
}

describe.each(RATES)('resampler from %i Hz', (rate) => {
  it('a tone keeps its frequency and level (440 Hz, 1 kHz, 3 kHz, 6 kHz)', () => {
    for (const hz of [440, 1000, 3000, 6000]) {
      const out = resampleAll(tone(rate, hz, 0.5), rate);
      expect(Math.abs(frequency(out, SAMPLE_RATE) - hz), `${hz} Hz`).toBeLessThan(hz * 0.005);
      expect(component(out, SAMPLE_RATE, hz), `${hz} Hz level`).toBeGreaterThan(0.5 * 0.95);
      expect(component(out, SAMPLE_RATE, hz), `${hz} Hz level`).toBeLessThan(0.5 * 1.05);
    }
  });

  it('energy above 8 kHz is at least 40 dB down (it would alias into the speech band)', () => {
    for (const hz of [8_500, 10_000, 12_000, 15_000, rate / 2 - 500]) {
      const input = tone(rate, hz, 0.4);
      const out = resampleAll(input, rate);
      // Measured away from the start and end, where the filter has its full history.
      const level = rms(out, 1600, out.length - 1600);
      expect(db(level / rms(input)), `${hz} Hz`).toBeLessThanOrEqual(-40);
    }
  });

  it('sample count: n seconds in give n seconds out, within ±100 ms (here: within a few samples)', () => {
    for (const seconds of [0.25, 1, 2.3]) {
      const out = resampleAll(tone(rate, 440, seconds), rate);
      expect(Math.abs(out.length - seconds * SAMPLE_RATE)).toBeLessThanOrEqual(2);
    }
  });

  it('no drift: after 10 s the output length still follows the exact ratio (positions are integers)', () => {
    const block = new Float32Array(128);
    let out = 0;
    const count = new Resampler(rate, (b) => (out += b.length));
    // A float step of rate/16000 would be off by ~1e-12 per sample; integer positions are exact at any length.
    const quanta = Math.round((10 * rate) / 128);
    for (let q = 0; q < quanta; q++) count.push(block);
    count.flush();
    expect(Math.abs(out - (quanta * 128 * SAMPLE_RATE) / rate)).toBeLessThanOrEqual(2);
  });

  it('the worklet core at this rate: 100 ms frames of 1600 samples, 10 per second, levels at most 30 a second', () => {
    const SECONDS = 3;
    const frames: Int16Array[] = [];
    let levels = 0;
    let zeros = 0;
    const core = new PcmCore((m: FromWorklet) => {
      if (m.type === 'frame') frames.push(m.pcm);
      else if (m.type === 'level') levels++;
      else if (m.type === 'zeros') zeros++;
    }, rate);
    core.onMessage({ type: 'begin', gen: 1 });
    const input = tone(rate, 440, SECONDS);
    for (let i = 0; i + 128 <= input.length; i += 128) core.process(input.subarray(i, i + 128));
    core.onMessage({ type: 'end', gen: 1, flush: true });
    const full = frames.slice(0, -1);
    expect(full.every((f) => f.length === FRAME_SAMPLES)).toBe(true);
    const total = frames.reduce((n, f) => n + f.length, 0);
    expect(Math.abs(total - SECONDS * SAMPLE_RATE)).toBeLessThanOrEqual(SAMPLE_RATE / 10); // ±100 ms
    expect(Math.abs(frames.length - SECONDS * 10)).toBeLessThanOrEqual(1);
    expect(levels).toBeLessThanOrEqual(SECONDS * 30);
    expect(levels).toBeGreaterThanOrEqual(SECONDS * 29);
    expect(zeros).toBe(0);
  });

  it(`exact zeros at ${rate} Hz still end as lost after the same time`, () => {
    let zerosAt: number | null = null;
    let samples = 0;
    const core = new PcmCore((m: FromWorklet) => {
      if (m.type === 'zeros') zerosAt = samples;
    }, rate);
    core.onMessage({ type: 'begin', gen: 1 });
    const block = new Float32Array(128);
    for (let q = 0; q < Math.round((3 * rate) / 128) && zerosAt === null; q++) {
      samples += 128;
      core.process(block);
    }
    expect(zerosAt).not.toBeNull();
    expect(Math.abs(zerosAt! / rate - 1.5)).toBeLessThan(0.01);
  });
});

describe('the 16 kHz path', () => {
  it('is bit for bit what it was: frames are the input converted to 16 bits, nothing resampled', () => {
    const frames: Int16Array[] = [];
    const core = new PcmCore((m: FromWorklet) => {
      if (m.type === 'frame') frames.push(m.pcm);
    });
    const input = new Float32Array(16_000);
    for (let i = 0; i < input.length; i++) input[i] = Math.sin(i * 0.37) * 0.7 + (i % 7) * 1e-4;
    core.onMessage({ type: 'begin', gen: 1 });
    for (let i = 0; i < input.length; i += 128) core.process(input.subarray(i, i + 128));
    core.onMessage({ type: 'end', gen: 1, flush: true });
    const got = new Int16Array(frames.reduce((n, f) => n + f.length, 0));
    let o = 0;
    for (const f of frames) {
      got.set(f, o);
      o += f.length;
    }
    expect([...got]).toEqual([...floatToInt16(input)]);
    // Passing 16000 explicitly is the same path.
    const explicit: Int16Array[] = [];
    const same = new PcmCore((m: FromWorklet) => {
      if (m.type === 'frame') explicit.push(m.pcm);
    }, SAMPLE_RATE);
    same.onMessage({ type: 'begin', gen: 1 });
    for (let i = 0; i < input.length; i += 128) same.process(input.subarray(i, i + 128));
    same.onMessage({ type: 'end', gen: 1, flush: true });
    expect(explicit.map((f) => [...f])).toEqual(frames.map((f) => [...f]));
  });

  it('refuses rates it cannot resample from', () => {
    expect(() => new Resampler(8_000, () => undefined)).toThrow(RangeError);
    expect(() => new Resampler(0, () => undefined)).toThrow(RangeError);
    expect(() => new Resampler(Number.NaN, () => undefined)).toThrow(RangeError);
  });
});
