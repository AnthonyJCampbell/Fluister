// The four sound cues (SPEC §5.6): original, short (≤ 200 ms) tones, synthesised here so the recorder window needs no
// sound files. Pure: returns the samples; the page plays them through its warm AudioContext.

export type CueName = 'start' | 'stop' | 'done' | 'error';

/** The longest a cue may be (§5.6). */
export const MAX_CUE_MS = 200;

interface Note {
  /** Hz. */
  freq: number;
  /** Start and length in ms. */
  at: number;
  ms: number;
}

/** Start rises, stop falls, done is one soft high note, error is two low notes. */
const NOTES: Record<CueName, readonly Note[]> = {
  start: [
    { freq: 660, at: 0, ms: 70 },
    { freq: 880, at: 70, ms: 90 },
  ],
  stop: [
    { freq: 880, at: 0, ms: 70 },
    { freq: 660, at: 70, ms: 90 },
  ],
  done: [{ freq: 1046.5, at: 0, ms: 140 }],
  error: [
    { freq: 330, at: 0, ms: 80 },
    { freq: 330, at: 110, ms: 80 },
  ],
};

/** Peak amplitude: quiet, well below full scale. */
const GAIN = 0.25;
/** Fade in and out per note, so no note clicks. */
const FADE_MS = 8;

/** The samples of a cue at `sampleRate`, mono, −1…1. */
export function cueSamples(name: CueName, sampleRate: number): Float32Array<ArrayBuffer> {
  const notes = NOTES[name];
  const totalMs = Math.max(...notes.map((n) => n.at + n.ms));
  const out = new Float32Array(Math.ceil((totalMs * sampleRate) / 1000));
  const fade = Math.max(1, Math.round((FADE_MS * sampleRate) / 1000));
  for (const note of notes) {
    const start = Math.round((note.at * sampleRate) / 1000);
    const len = Math.round((note.ms * sampleRate) / 1000);
    for (let i = 0; i < len && start + i < out.length; i++) {
      const env = Math.min(1, i / fade, (len - 1 - i) / fade);
      out[start + i]! += GAIN * env * Math.sin((2 * Math.PI * note.freq * i) / sampleRate);
    }
  }
  return out;
}
