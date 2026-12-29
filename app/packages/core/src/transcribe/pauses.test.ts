// SPEC §4.4.2 step 5 (D39): the silence before a segment.
import { describe, expect, it } from 'vitest';
import { pauseBefore } from './pauses';

describe('pauseBefore', () => {
  const regions = [
    { start: 10, end: 20 },
    { start: 50, end: 70 },
  ];
  it('is the silence between two regions', () => expect(pauseBefore(25, 80, regions)).toBe(30));
  it('is 0 before the first speech', () => expect(pauseBefore(0, 30, regions)).toBe(0));
  it('is 0 without speech', () => expect(pauseBefore(80, 90, regions)).toBe(0));
});
