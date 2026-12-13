// S30c (SPEC §4.4.2 step 2, D30): the streaming gain on the VAD's input. Pure logic; the real Silero VAD is in
// vad-gain.engine.test.ts.
import { describe, expect, it } from 'vitest';
import { VAD_GAIN, VadGain } from './vad-gain';

const BLOCK = VAD_GAIN.blockSize;

/** `blocks` blocks of a square wave of `amp`. */
function tone(blocks: number, amp: number): Int16Array {
  const out = new Int16Array(blocks * BLOCK);
  for (let i = 0; i < out.length; i++) out[i] = i % 2 === 0 ? amp : -amp;
  return out;
}

function concat(...parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const db = (from: number, to: number) => 20 * Math.log10(to / from);
const peakOf = (a: Int16Array, from = 0, to = a.length) => {
  let p = 0;
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(a[i]!));
  return p;
};

describe('VadGain', () => {
  it('brings quiet speech to the target level', () => {
    const amp = Math.round(32767 * 10 ** (-30 / 20)); // −30 dBFS
    const out = new VadGain().push(tone(40, amp));
    expect(out.length).toBe(40 * BLOCK);
    // Once the level window is full of speech, the gain is target − level: +24 dB.
    expect(db(amp, peakOf(out, 35 * BLOCK))).toBeCloseTo(24, 0);
  });

  it('never gives more than +30 dB, and never attenuates', () => {
    const g = new VadGain();
    const out = g.push(tone(40, 10)); // about −70 dBFS
    expect(peakOf(out, 35 * BLOCK)).toBe(Math.round(10 * 10 ** (30 / 20)));
    expect(g.maxGainDb).toBe(30);
    const loud = new VadGain();
    const input = tone(40, 30000);
    expect(loud.push(input)).toEqual(input);
    expect(loud.maxGainDb).toBe(0);
  });

  it('never clips the copy, even when loud speech follows silence', () => {
    const g = new VadGain();
    const out = g.push(concat(new Int16Array(10 * BLOCK), tone(5, 20000)));
    expect(peakOf(out)).toBeLessThanOrEqual(32767);
    // The first loud block gets only the gain that fits (at most +4.3 dB).
    expect(peakOf(out, 10 * BLOCK, 11 * BLOCK)).toBeLessThanOrEqual(32767);
    expect(g.blockGainsDb[10]).toBeCloseTo(db(20000, 32767), 1);
  });

  it('a click of one block does not hold the gain down for the speech after it', () => {
    const quiet = Math.round(32767 * 10 ** (-40 / 20));
    const click = Math.round(32767 * 10 ** (-1 / 20));
    const g = new VadGain();
    g.push(concat(tone(10, quiet), tone(1, click), tone(3, quiet), tone(20, quiet)));
    const gains = g.blockGainsDb;
    expect(gains[10]).toBeLessThan(1); // the click itself is not lifted
    // Right after the click (100 ms = 3 blocks), the quiet speech gets the full +30 dB again.
    for (let i = 11; i < gains.length; i++) expect(gains[i], `block ${i}`).toBe(30);
  });

  it('holds back a partial block until it is complete or flushed', () => {
    const amp = 1000;
    const input = tone(3, amp).subarray(0, 2 * BLOCK + 100);
    const g = new VadGain();
    const a = g.push(input.subarray(0, 300));
    expect(a.length).toBe(0);
    const b = g.push(input.subarray(300, 2 * BLOCK + 100));
    expect(b.length).toBe(2 * BLOCK);
    const c = g.flush();
    expect(c.length).toBe(100);
    expect(g.flush().length).toBe(0);
    expect(peakOf(c)).toBeGreaterThan(amp);
  });

  it('digital silence stays silence, at the full gain', () => {
    const g = new VadGain();
    expect(g.push(new Int16Array(3 * BLOCK)).every((x) => x === 0)).toBe(true);
    expect(g.maxGainDb).toBe(30);
  });

  it('does not change the samples it was given', () => {
    const input = tone(4, 500);
    const copy = input.slice();
    new VadGain().push(input);
    expect(input).toEqual(copy);
  });
});
