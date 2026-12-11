// The live-segmentation cut rules of SPEC §4.4.2, as a pure function over VAD speech regions.
// Each decision uses only what was heard up to `decidedAtMs`, so a live pipeline can reach the same cuts.
export const DEFAULTS = Object.freeze({
  padMs: 200,
  minPauseMs: 500,
  minSpeechMs: 3000,
  maxSegmentMs: 28000,
  searchMs: 3000, // a forced cut looks for the quietest stretch in this tail of the segment
  quietMs: 100,
});

/** Middle of the quietest `quietMs` stretch (lowest energy) that lies inside [fromMs, toMs]. */
function quietestPoint(samples, sampleRate, fromMs, toMs, quietMs) {
  const perMs = sampleRate / 1000;
  const width = Math.round(quietMs * perMs);
  let best = { energy: Infinity, atMs: toMs };
  for (let ms = fromMs; ms + quietMs <= toMs; ms += 10) {
    const start = Math.round(ms * perMs);
    let energy = 0;
    for (let i = start; i < start + width && i < samples.length; i++) energy += samples[i] * samples[i];
    if (energy < best.energy) best = { energy, atMs: ms + quietMs / 2 };
  }
  return best.atMs;
}

/**
 * @param {{startMs: number, endMs: number}[]} regions unpadded speech regions, in order
 * @param {Float32Array} samples the whole recording, mono
 * @returns {{startMs, endMs, reason: 'pause'|'max-length'|'end', decidedAtMs, speechMs}[]}
 */
export function planSegments(regions, samples, options = {}) {
  const o = { sampleRate: 16000, ...DEFAULTS, ...options };
  const totalMs = Math.round((samples.length / o.sampleRate) * 1000);
  const segments = [];
  let start = null; // start of the open segment
  let cutAt = 0; // end of the last segment: nothing before it is used again
  let open = []; // regions with speech in the open segment

  const speechIn = (from, to) => open.reduce((sum, r) => sum + Math.max(0, Math.min(r.endMs, to) - Math.max(r.startMs, from)), 0);
  const emit = (endMs, reason, decidedAtMs) => {
    segments.push({ startMs: start, endMs, reason, decidedAtMs, speechMs: speechIn(start, endMs) });
    cutAt = endMs;
  };

  for (let i = 0; i < regions.length; i++) {
    const region = regions[i];
    const paddedStart = Math.max(cutAt, region.startMs - o.padMs, 0);
    const paddedEnd = Math.min(totalMs, region.endMs + o.padMs);
    start ??= paddedStart;
    open.push(region);

    // Length cap: cut as often as needed so that no segment exceeds maxSegmentMs.
    while (paddedEnd - start > o.maxSegmentMs) {
      const limit = start + o.maxSegmentMs;
      const at = quietestPoint(samples, o.sampleRate, limit - o.searchMs, limit, o.quietMs);
      emit(at, 'max-length', limit);
      open = open.filter((r) => r.endMs > at);
      // Skip pure silence between the cut and the next speech.
      start = Math.max(at, (open[0]?.startMs ?? region.startMs) - o.padMs);
    }

    // Pause rule: a long enough pause after enough speech closes the segment.
    const next = regions[i + 1];
    const pauseMs = (next ? next.startMs : totalMs) - region.endMs;
    if (pauseMs >= o.minPauseMs && speechIn(start, paddedEnd) >= o.minSpeechMs) {
      emit(paddedEnd, 'pause', region.endMs + o.minPauseMs);
      start = null;
      open = [];
    }
  }

  if (start !== null) emit(Math.min(totalMs, regions.at(-1).endMs + o.padMs), 'end', totalMs);
  return segments;
}
