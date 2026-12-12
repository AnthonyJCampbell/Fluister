import { describe, expect, it } from 'vitest';
import { MAX_CUE_MS, cueSamples, type CueName } from './cues';

const NAMES: CueName[] = ['start', 'stop', 'done', 'error'];

describe('cues (§5.6)', () => {
  it.each(NAMES)('%s is at most 200 ms, audible, never clips, and starts and ends silent', (name) => {
    const s = cueSamples(name, 16_000);
    expect((s.length / 16_000) * 1000).toBeLessThanOrEqual(MAX_CUE_MS);
    const peak = s.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThanOrEqual(0.5);
    expect(Math.abs(s[0]!)).toBeLessThan(0.01);
    expect(Math.abs(s[s.length - 1]!)).toBeLessThan(0.05);
  });

  it('the four cues differ', () => {
    const sums = NAMES.map((n) =>
      cueSamples(n, 16_000)
        .reduce((a, v, i) => a + v * (i % 7), 0)
        .toFixed(3),
    );
    expect(new Set(sums).size).toBe(4);
  });

  it('scales with the sample rate', () => {
    expect(cueSamples('done', 48_000).length).toBe(cueSamples('done', 16_000).length * 3);
  });
});
