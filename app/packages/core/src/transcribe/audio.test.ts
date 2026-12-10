// S30: sample-level helpers of the pipeline (SPEC §4.4.2).
import { describe, expect, it } from 'vitest';
import { overlap, padRegions, peakDbfs, quietestCut, SampleBuffer, shortenSilences } from './audio';

describe('SampleBuffer', () => {
  it('grows, slices, tracks the peak and clears', () => {
    const b = new SampleBuffer();
    b.append(new Int16Array(0));
    expect(b.length).toBe(0);
    for (let i = 0; i < 30; i++)
      b.append(Int16Array.from({ length: 1000 }, (_, j) => (j === 5 && i === 7 ? -32768 : i)));
    expect(b.length).toBe(30_000);
    expect(b.peak).toBe(32768);
    expect(Array.from(b.slice(999, 1002))).toEqual([0, 1, 1]);
    expect(b.slice(-5, 2).length).toBe(2);
    expect(b.slice(29_999, 40_000).length).toBe(1);
    expect(b.slice(10, 5).length).toBe(0);
    expect(b.view(1000, 1003)).toEqual(Int16Array.from([1, 1, 1]));
    b.clear();
    expect(b.length).toBe(0);
    expect(b.peak).toBe(0);
    expect(b.slice(0, 10).length).toBe(0);
  });
});

describe('peakDbfs', () => {
  it('is −Infinity for silence and 0 at full scale', () => {
    expect(peakDbfs(0)).toBe(-Infinity);
    expect(peakDbfs(32768)).toBe(0);
    expect(peakDbfs(103)).toBeLessThan(-50);
    expect(peakDbfs(104)).toBeGreaterThan(-50);
  });
});

describe('quietestCut', () => {
  it('finds the quietest window and prefers the latest of equal ones', () => {
    const a = new Int16Array(1000).fill(100);
    a.fill(0, 200, 300);
    expect(quietestCut(a, 0, 1000, 100, 10)).toBe(250);
    expect(quietestCut(new Int16Array(1000), 0, 1000, 100, 10)).toBe(950);
  });

  it('a range no longer than the window: its middle', () => {
    expect(quietestCut(new Int16Array(1000), 100, 180, 100, 10)).toBe(140);
    expect(quietestCut(new Int16Array(10), -50, 500, 100, 10)).toBe(5);
  });
});

describe('padRegions and overlap', () => {
  it('pads, clamps, merges and skips empty regions', () => {
    expect(
      padRegions(
        [
          { start: 50, end: 100 },
          { start: 300, end: 400 },
          { start: 450, end: 500 },
          { start: 990, end: 990 },
        ],
        100,
        1000,
      ),
    ).toEqual([
      { start: 0, end: 600 }, // touching and overlapping padded regions merge
      { start: 890, end: 1000 },
    ]);
    expect(padRegions([{ start: 2000, end: 2100 }], 10, 1000)).toEqual([]);
  });

  it('counts the samples of regions inside a range', () => {
    const r = [
      { start: 0, end: 100 },
      { start: 200, end: 300 },
    ];
    expect(overlap(r, 50, 250)).toBe(100);
    expect(overlap(r, 100, 200)).toBe(0);
  });
});

describe('shortenSilences', () => {
  const sig = Int16Array.from({ length: 100 }, (_, i) => i);

  it('keeps short silences and the middle of long ones', () => {
    const out = shortenSilences(sig, [{ start: 40, end: 50 }], 10);
    // leading 0–40 → 15–25, speech 40–50, trailing 50–100 → 70–80
    expect(Array.from(out)).toEqual([
      ...Array.from({ length: 10 }, (_, i) => 15 + i),
      ...Array.from({ length: 10 }, (_, i) => 40 + i),
      ...Array.from({ length: 10 }, (_, i) => 70 + i),
    ]);
    expect(shortenSilences(sig, [{ start: 5, end: 95 }], 10)).toEqual(sig);
  });

  it('handles no speech, speech to the end and overlapping regions', () => {
    expect(shortenSilences(sig, [], 10).length).toBe(10);
    expect(shortenSilences(sig, [{ start: 0, end: 100 }], 10)).toEqual(sig);
    expect(
      shortenSilences(
        sig,
        [
          { start: 0, end: 60 },
          { start: 50, end: 100 },
        ],
        10,
      ),
    ).toEqual(sig);
  });
});
