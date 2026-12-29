// SPEC §4.4.2 step 3 (D39): long silences inside a segment are shortened before the engine hears it. Pure.
// Why: a segment now spans several pauses, and people who think aloud pause for seconds. Parakeet writes a full stop at
// a long silence even in the middle of a sentence, and silence costs as much engine time as speech.
import type { Range } from './audio';

/**
 * Copies `[from, to)` of `view` (whose first sample is position `from`), with every silence longer than `max` samples
 * cut down to `max`: half of it kept on each side, so no speech and none of its padding is lost. `regions` are the
 * (unpadded) speech regions, ascending.
 */
export function shortenPauses(
  view: Int16Array,
  from: number,
  to: number,
  regions: readonly Range[],
  max: number,
): Int16Array {
  const half = Math.floor(max / 2);
  const keep: Range[] = [];
  let at = from; // start of the stretch being kept
  let silentFrom = from; // where the current silence began
  for (const r of regions) {
    if (r.end <= from || r.start >= to) continue;
    const start = Math.max(r.start, from);
    // The silence before the first region has no speech in front of it, so only its last half is kept.
    const head = silentFrom === from ? 0 : half;
    if (start - silentFrom > head + half) {
      if (silentFrom + head > at) keep.push({ start: at, end: silentFrom + head });
      at = start - half;
    }
    silentFrom = Math.max(silentFrom, Math.min(r.end, to));
  }
  keep.push({ start: at, end: to });
  const out = new Int16Array(keep.reduce((n, k) => n + k.end - k.start, 0));
  let o = 0;
  for (const k of keep) {
    out.set(view.subarray(k.start - from, k.end - from), o);
    o += k.end - k.start;
  }
  return out;
}

/** Silence between the speech before `from` and the first speech in `[from, to)`; 0 for a cut inside speech. */
export function pauseBefore(from: number, to: number, regions: readonly Range[]): number {
  const i = regions.findIndex((r) => r.end > from && r.start < to);
  return i <= 0 ? 0 : Math.max(0, regions[i]!.start - regions[i - 1]!.end);
}
