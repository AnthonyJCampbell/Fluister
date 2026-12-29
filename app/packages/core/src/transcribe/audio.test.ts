// S30: sample-level helpers of the pipeline (SPEC §4.4.2).
import { describe, expect, it } from 'vitest';
import { overlap, padRegions, peakDbfs, quietestCut, SampleBuffer } from './audio';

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

describe('SampleBuffer.dropBefore (D34: memory stays flat)', () => {
  const ramp = (from: number, n: number) => Int16Array.from({ length: n }, (_, i) => from + i);

  it('releases everything before a position; positions stay absolute; the peak is kept', () => {
    const b = new SampleBuffer();
    b.append(ramp(0, 100));
    b.append(Int16Array.from([30_000]));
    b.append(ramp(101, 100));
    expect(b.held).toBe(201);
    b.dropBefore(150); // inside the third frame
    expect(b.start).toBe(150);
    expect(b.held).toBe(51);
    expect(b.length).toBe(201);
    expect(b.peak).toBe(30_000);
    expect(Array.from(b.slice(150, 153))).toEqual([150, 151, 152]);
    // Before the start: clamped to what is held.
    expect(Array.from(b.slice(0, 152))).toEqual([150, 151]);
    expect(Array.from(b.view(140, 151))).toEqual([150]);
    b.append(ramp(201, 10));
    expect(Array.from(b.view(199, 203))).toEqual([199, 200, 201, 202]);
    b.dropBefore(100); // behind the start: nothing changes
    expect(b.start).toBe(150);
    b.dropBefore(10_000); // past the end: everything goes
    expect(b.held).toBe(0);
    expect(b.start).toBe(211);
    expect(b.slice(0, 300).length).toBe(0);
  });

  it('zeroes the frames it lets go of', () => {
    const b = new SampleBuffer();
    const frame = ramp(1, 10);
    b.append(frame);
    const inner = b.view(0, 10);
    b.dropBefore(10);
    expect(Array.from(inner)).toEqual(new Array(10).fill(0));
    expect(Array.from(frame)).toEqual(Array.from(ramp(1, 10))); // the caller's frame is untouched (a copy is held)
  });

  it('a view across frames is a copy with the same samples', () => {
    const b = new SampleBuffer();
    b.append(ramp(0, 5));
    b.append(ramp(5, 5));
    expect(Array.from(b.view(3, 7))).toEqual([3, 4, 5, 6]);
    expect(b.view(8, 8).length).toBe(0);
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
