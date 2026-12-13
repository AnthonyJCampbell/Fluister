// Live segmentation (SPEC §4.4.2 step 3), simulated on a virtual clock.
// S1d's planSegments gives each cut the audio time at which a live pipeline could decide it (`decidedAtMs`).
// The engine works through the queue one segment at a time; a segment starts at max(previous finish, decided).
// Release is the end of the audio; the result is how long after release the last segment finishes.
// The simulation runs the segments back to back and adds up measured times, so it does not model CPU
// contention between recording and transcription (recording costs little; stated in the report).

/** Virtual schedule. `segments`: [{ decidedAtMs }]; `durations`: measured ms per segment. */
export function schedule(segments, durations, releaseMs) {
  let t = 0;
  const finishes = segments.map((s, i) => {
    t = Math.max(t, s.decidedAtMs) + durations[i];
    return t;
  });
  return { finishes, afterReleaseMs: Math.max(0, t - releaseMs) };
}

/**
 * With live segmentation off: the whole recording, with every silence longer than 1 s shortened to 1 s
 * (silence = gaps between padded VAD regions). Returns Int16Array.
 */
export function shortenSilences(int16, regions, { padMs = 200, maxGapMs = 1000, sampleRate = 16000 } = {}) {
  if (regions.length === 0) return int16;
  const perMs = sampleRate / 1000;
  const totalMs = (int16.length / sampleRate) * 1000;
  const keep = []; // [fromMs, toMs]
  let cursor = 0;
  for (const r of regions) {
    const from = Math.max(0, r.startMs - padMs);
    const to = Math.min(totalMs, r.endMs + padMs);
    const gap = from - cursor;
    if (gap > maxGapMs) keep.push([cursor, cursor + maxGapMs / 2], [from - maxGapMs / 2, to]);
    else keep.push([cursor, to]);
    cursor = Math.max(cursor, to);
  }
  const tail = totalMs - cursor;
  keep.push([cursor, cursor + Math.min(tail, maxGapMs)]);
  const parts = keep.filter(([a, b]) => b > a).map(([a, b]) => int16.subarray(Math.round(a * perMs), Math.round(b * perMs)));
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const slice = (int16, { startMs, endMs }, sampleRate = 16000) =>
  int16.subarray(Math.round((startMs * sampleRate) / 1000), Math.round((endMs * sampleRate) / 1000));
