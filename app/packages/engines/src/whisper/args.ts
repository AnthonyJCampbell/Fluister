// Argument builder for whisper.cpp (SPEC §4.4.3), with S1a's answers (spikes/s1a/REPORT.md §5):
// - always the language (en, nl or auto); threads 4; quality fast = -bs 2 -bo 2, accurate = -bs 5 -bo 5;
// - --suppress-nst; timestamps on (the parser strips them); no -ac (it did not keep WER within 1 point);
// - output: the server's verbose_json (the only format with no_speech_prob and avg_logprob).
// Server only: -nlp. verbose_json's language_probabilities run an extra language-detection pass (a whole encoder run)
// on every request, even with a forced language; that was why S1a measured the warm server slower than the cli
// (S11 probe: small-q5_1 on jfk.wav, 16.9 s with probabilities, 9.3 s with -nlp, 10.1 s for the cli). The pipeline
// never uses per-language scores (the Transcript carries one language), and the server still names the language.
// -pp makes both print progress lines to stderr, which the engine reads for progress and the no-progress timeout.
import type { Language } from '@fluister/core/contracts/types';

/** S1a: 4 (the physical cores of the demo laptop); 6 and 8 gained nothing for base and small. */
export const WHISPER_THREADS = 4;

export const QUALITY = {
  fast: { beam: 2, best: 2 },
  accurate: { beam: 5, best: 5 },
} as const satisfies Record<'fast' | 'accurate', { beam: number; best: number }>;

export const LOOPBACK = '127.0.0.1';

export interface ServerArgsInput {
  /** What `-m` gets: see processLaunch() in process.ts. */
  modelArg: string;
  port: number;
  threads?: number;
}

/** whisper-server's command line. Per-request settings (language, quality) go in the request: inferenceFields(). */
export function serverArgs({ modelArg, port, threads = WHISPER_THREADS }: ServerArgsInput): string[] {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new RangeError('port out of range');
  return [
    '-m',
    modelArg,
    '-t',
    String(threads),
    '--host',
    LOOPBACK,
    '--port',
    String(port),
    '--suppress-nst',
    '-nlp',
    '-pp',
  ];
}

export interface RequestInput {
  language: Language;
  quality: 'fast' | 'accurate';
}

/** The multipart fields of one /inference request (besides the audio file). */
export function inferenceFields({ language, quality }: RequestInput): [string, string][] {
  const q = QUALITY[quality];
  return [
    ['language', language],
    ['response_format', 'verbose_json'],
    ['temperature', '0'],
    ['beam_size', String(q.beam)],
    ['best_of', String(q.best)],
    ['suppress_non_speech', 'true'],
    ['no_timestamps', 'false'],
  ];
}

export interface CliArgsInput extends RequestInput {
  modelArg: string;
  /** Absolute path of the segment's WAV file in the dictation's audio folder (§3.6). */
  wavPath: string;
  threads?: number;
}

/** whisper-cli's command line for one segment (the fallback mode). Text with timestamps on stdout. */
export function cliArgs({ modelArg, wavPath, language, quality, threads = WHISPER_THREADS }: CliArgsInput): string[] {
  const q = QUALITY[quality];
  return [
    '-m',
    modelArg,
    '-f',
    wavPath,
    '-l',
    language,
    '-t',
    String(threads),
    '-bs',
    String(q.beam),
    '-bo',
    String(q.best),
    '--suppress-nst',
    '-pp',
  ];
}

/** whisper-cli's version query, for the self-test. */
export const VERSION_ARGS = ['--version'] as const;
