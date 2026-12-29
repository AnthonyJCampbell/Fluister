// SPEC §4.4.2 step 5 (D39): how long the silence before a segment was, for the paragraphs of §4.5. Pure.
import type { Range } from './audio';

/** Silence between the speech before `from` and the first speech in `[from, to)`; 0 for a cut inside speech. */
export function pauseBefore(from: number, to: number, regions: readonly Range[]): number {
  const i = regions.findIndex((r) => r.end > from && r.start < to);
  return i <= 0 ? 0 : Math.max(0, regions[i]!.start - regions[i - 1]!.end);
}
