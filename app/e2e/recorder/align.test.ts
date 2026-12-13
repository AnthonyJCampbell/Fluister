// #101: the recorder e2e tests compare a recording with jfk.wav. Under load Chromium inserts 10 ms buffers of silence
// when its capture FIFO runs dry; matchFixture follows the fixture past them in 50 ms blocks and charges them to the
// ±100 ms length budget. These cases build recordings from the fixture by hand.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURES_DIR } from '../../test-support/paths';
import { correlation, findOffset, matchFixture, wavSamples } from './align';

const RATE = 16_000;
const fixture = wavSamples(readFileSync(path.join(FIXTURES_DIR, 'audio', 'jfk.wav'))).samples;

/** Low, never-zero noise: the fake device's lead-in and tail. */
function noise(n: number, seed = 1, scale = 7): Int16Array {
  const out = new Int16Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out[i] = ((x >> 16) % scale) + 1;
  }
  return out;
}

function concat(parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Lead-in + the fixture with `gaps` ([fixture index, samples]) of silence inserted + a tail. */
function record(gaps: [number, number][]): Int16Array {
  const parts: Int16Array[] = [noise(3_000)];
  let from = 0;
  for (const [at, n] of gaps) {
    parts.push(fixture.subarray(from, at), new Int16Array(n));
    from = at;
  }
  parts.push(fixture.subarray(from), noise(RATE, 2));
  return concat(parts);
}

/** The fixture with `n` samples cut out at fixture index `at` (audio lost, not replaced). */
function lose(at: number, n: number): Int16Array {
  return concat([noise(3_000), fixture.subarray(0, at), fixture.subarray(at + n), noise(RATE, 2)]);
}

describe('matchFixture (issue 101)', () => {
  it('a clean recording: every voiced block found, no length error', () => {
    const m = matchFixture(record([]), fixture, RATE);
    expect(m.blocks).toBeGreaterThan(100);
    expect(m.matched).toBe(1);
    expect(m.lengthError).toBe(0);
  });

  it('10 ms silences inside the compared seconds: the old one-alignment check fails, matchFixture follows them', () => {
    const raw = record([
      [RATE + RATE / 2, 160], // inside the second second
      [6 * RATE, 160],
      [fixture.length - RATE / 2, 160], // inside the last second
    ]);
    // What the tests did before: one alignment for the whole second.
    const start = findOffset(raw, fixture, 3 * RATE, RATE);
    expect(correlation(raw, start + RATE, fixture, RATE, RATE)).toBeLessThan(0.9);

    const m = matchFixture(raw, fixture, RATE);
    expect(m.matched).toBeGreaterThanOrEqual(0.95);
    expect(m.lengthError).toBe(480);
  });

  it('inserted silence still uses up the ±100 ms budget: twelve 10 ms buffers (120 ms) fail it', () => {
    const gaps: [number, number][] = Array.from({ length: 12 }, (_, i) => [RATE + i * 12_000 + 37, 160]);
    const m = matchFixture(record(gaps), fixture, RATE);
    expect(m.lengthError).toBe(1920);
    expect(m.lengthError).toBeGreaterThan(RATE / 10);
  });

  it('lost audio counts too: 60 ms lost is a 60 ms length error; 120 ms lost breaks the budget', () => {
    const small = matchFixture(lose(5 * RATE, 960), fixture, RATE);
    expect(small.matched).toBeGreaterThanOrEqual(0.95);
    expect(small.lengthError).toBe(960);
    const big = matchFixture(lose(5 * RATE, 1_920), fixture, RATE);
    expect(big.lengthError).toBe(1_920);
    expect(big.lengthError).toBeGreaterThan(RATE / 10);
  });

  it('a second of something else instead of the fixture fails the match', () => {
    const raw = record([]);
    raw.set(noise(RATE, 9, 4000), 3_000 + 4 * RATE);
    expect(matchFixture(raw, fixture, RATE).matched).toBeLessThan(0.95);
  });

  it('a clean recording: the first and the last voiced block both match', () => {
    const m = matchFixture(record([]), fixture, RATE);
    expect(m.firstMatched).toBe(true);
    expect(m.lastMatched).toBe(true);
  });

  it('the last 400 ms of the fixture missing: the last voiced block does not match', () => {
    const cut = fixture.subarray(0, fixture.length - 0.4 * RATE);
    const raw = concat([noise(3_000), cut, noise(RATE, 2)]);
    const m = matchFixture(raw, fixture, RATE);
    expect(m.lastMatched).toBe(false);
    expect(m.firstMatched).toBe(true);
  });

  it('the first 400 ms of speech missing (lead-in of 8000 samples): the first voiced block does not match', () => {
    let v = 0;
    while (Math.abs(fixture[v]!) < 300) v++;
    const raw = concat([noise(8_000), fixture.subarray(v + 0.4 * RATE), noise(RATE, 2)]);
    const m = matchFixture(raw, fixture, RATE);
    expect(m.firstMatched).toBe(false);
    expect(m.lastMatched).toBe(true);
  });

  it('10 ms silences at the very start and end still match both ends', () => {
    const m = matchFixture(
      record([
        [1_000, 160],
        [fixture.length - 1_000, 160],
      ]),
      fixture,
      RATE,
    );
    expect(m.firstMatched).toBe(true);
    expect(m.lastMatched).toBe(true);
  });
});
