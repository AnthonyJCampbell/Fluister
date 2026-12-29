// SPEC §4.4.2 step 3 (D39): shortened silences.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pauseBefore, shortenPauses } from './pauses';

/** Sample i holds i, so the output shows exactly what was kept. */
const ramp = (from: number, to: number): Int16Array => Int16Array.from({ length: to - from }, (_, i) => from + i);
const run = (from: number, to: number, regions: [number, number][], max: number): number[] => [
  ...shortenPauses(
    ramp(from, to),
    from,
    to,
    regions.map(([start, end]) => ({ start, end })),
    max,
  ),
];
const span = (a: number, b: number): number[] => Array.from({ length: b - a }, (_, i) => a + i);

describe('shortenPauses', () => {
  it('cuts the middle out of a long silence and keeps half of the limit on each side', () => {
    expect(
      run(
        0,
        100,
        [
          [0, 20],
          [80, 100],
        ],
        10,
      ),
    ).toEqual([...span(0, 25), ...span(75, 100)]);
  });
  it('keeps a silence of exactly the limit', () => {
    expect(
      run(
        0,
        50,
        [
          [0, 20],
          [30, 50],
        ],
        10,
      ),
    ).toEqual(span(0, 50));
  });
  it('keeps only the last half before the first speech', () => {
    expect(
      run(
        100,
        200,
        [
          [10, 90],
          [180, 200],
        ],
        10,
      ),
    ).toEqual(span(175, 200));
  });
  it('leaves the silence at the end to the caller', () => {
    expect(run(0, 100, [[0, 20]], 10)).toEqual(span(0, 100));
  });
  it('a cut inside speech keeps everything', () => {
    expect(run(50, 100, [[0, 120]], 10)).toEqual(span(50, 100));
  });

  it('never loses a sample of speech or changes the order (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 1, max: 60 }), fc.integer({ min: 1, max: 40 })), {
          minLength: 1,
          maxLength: 8,
        }),
        fc.nat(30),
        fc.integer({ min: 2, max: 40 }),
        (gaps, start, max) => {
          const regions: [number, number][] = [];
          let at = 0;
          for (const [silence, speech] of gaps) {
            regions.push([at + silence, at + silence + speech]);
            at += silence + speech;
          }
          const out = run(Math.min(start, at - 1), at, regions, max);
          const has = new Set(out);
          expect(out).toEqual([...out].sort((a, b) => a - b));
          for (const [a, b] of regions)
            for (const s of span(Math.max(a, Math.min(start, at - 1)), b)) expect(has.has(s)).toBe(true);
        },
      ),
    );
  });
});

describe('pauseBefore', () => {
  const regions = [
    { start: 10, end: 20 },
    { start: 50, end: 70 },
  ];
  it('is the silence between two regions', () => expect(pauseBefore(25, 80, regions)).toBe(30));
  it('is 0 before the first speech', () => expect(pauseBefore(0, 30, regions)).toBe(0));
  it('is 0 without speech', () => expect(pauseBefore(80, 90, regions)).toBe(0));
});
