// Test helpers for the transcribe tests (not product code; excluded from coverage by name): synthetic audio made of
// tone bursts, and a SpeechEngine that "hears" each burst as one word, so cuts that split or lose audio change
// the text.
import type { EngineError, Pcm, SpeechEngine, Transcript, TranscribeOptions } from '../contracts/engine';
import type { Result } from '../contracts/types';

export const SPM = 16;

/** A piece of audio: `ms` long, a square wave of `amp` (0 = silence). */
export type Piece = [ms: number, amp: number];

export function audio(pieces: Piece[]): Int16Array {
  const total = pieces.reduce((n, [ms]) => n + ms * SPM, 0);
  const out = new Int16Array(total);
  let at = 0;
  for (const [ms, amp] of pieces) {
    for (let i = 0; i < ms * SPM; i++) out[at + i] = i % 2 === 0 ? amp : -amp;
    at += ms * SPM;
  }
  return out;
}

/** Words as 300 ms bursts 100 ms apart (the VAD hears one stretch of speech; the engine hears words). */
export function words(amps: number[]): Piece[] {
  const out: Piece[] = [];
  amps.forEach((a, i) => {
    if (i > 0) out.push([100, 0]);
    out.push([300, a]);
  });
  return out;
}

/** The word the tone engine hears for a burst of this amplitude. */
export const word = (amp: number) => `w${Math.round(amp / 1000)}`;

export interface ToneCall {
  samples: Int16Array;
  options: TranscribeOptions;
}

export class ToneEngine implements SpeechEngine {
  readonly calls: ToneCall[] = [];
  /** Calls (by index) that hang until aborted. */
  hangAt = new Set<number>();
  /** Calls (by index) that report progress once and then hang. */
  stallAt = new Set<number>();
  /** Calls (by index) that fail with an engine error. */
  failAt = new Map<number, EngineError>();
  /** Language reported for `auto`, per call (default 'en'). */
  detect: string[] = [];

  constructor(readonly id: 'whisper' | 'parakeet' | 'fake' = 'fake') {}

  async load(): Promise<Result<void, EngineError>> {
    return { ok: true, value: undefined };
  }

  async transcribe(
    audio: Pcm,
    options: TranscribeOptions,
    signal: AbortSignal,
  ): Promise<Result<Transcript, EngineError>> {
    const n = this.calls.length;
    this.calls.push({ samples: audio.samples.slice(), options });
    if (this.stallAt.has(n)) options.onProgress?.(0.1);
    if (this.hangAt.has(n) || this.stallAt.has(n)) {
      await new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener('abort', () => r())));
    }
    if (signal.aborted) return { ok: false, error: 'cancelled' };
    const fail = this.failAt.get(n);
    if (fail !== undefined) return { ok: false, error: fail };
    options.onProgress?.(0.5);
    await Promise.resolve();
    options.onProgress?.(1);
    const heard = hear(audio.samples);
    return {
      ok: true,
      value: {
        language: options.language === 'auto' ? (this.detect[n] ?? 'en') : options.language,
        languageProbability: 0.9,
        speechMs: null,
        segments: heard.length === 0 ? [] : [{ text: ` ${heard.join(' ')}` }],
      },
    };
  }

  async selfTest(): Promise<Result<{ cpuVariant: string | null; ms: number }, EngineError>> {
    return { ok: true, value: { cpuVariant: null, ms: 0 } };
  }

  async dispose(): Promise<void> {}
}

/** Bursts of sound separated by at least 50 ms of quiet, each as a word by its peak. */
export function hear(samples: Int16Array): string[] {
  const out: string[] = [];
  let peak = 0;
  let quiet = Infinity;
  for (const s of samples) {
    const a = Math.abs(s);
    if (a >= 500) {
      if (quiet >= 50 * SPM && peak > 0) {
        out.push(word(peak));
        peak = 0;
      }
      peak = Math.max(peak, a);
      quiet = 0;
    } else quiet++;
  }
  if (peak > 0) out.push(word(peak));
  return out;
}
