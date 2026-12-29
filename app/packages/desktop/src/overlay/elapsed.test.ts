// S32 (D34): with no length cap the overlay timer goes past an hour: m:ss, then h:mm:ss (SPEC §5.2).
import { describe, expect, it } from 'vitest';
import { formatElapsed } from './elapsed';

describe('formatElapsed', () => {
  it.each([
    [0, '0:00'],
    [999, '0:00'],
    [12_000, '0:12'],
    [10 * 60_000, '10:00'],
    [59 * 60_000 + 59_999, '59:59'],
    [60 * 60_000, '1:00:00'],
    [60 * 60_000 + 61_000, '1:01:01'],
    [10 * 3_600_000 + 5 * 60_000 + 9000, '10:05:09'],
    [-5, '0:00'],
  ])('%i ms → %s', (ms, text) => {
    expect(formatElapsed(ms)).toBe(text);
  });
});
