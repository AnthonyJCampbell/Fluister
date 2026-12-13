// SPEC §3.3, speech engine: whisper, parakeet, fake. Frozen after S3.
import type { Language, Result } from './types';

export interface InstalledModel {
  id: string;
  engine: 'whisper' | 'parakeet';
  files: string[];
  builtIn: boolean;
}
export interface TranscribeOptions {
  language: Language;
  /** Whisper only. */
  quality: 'fast' | 'accurate';
  timeoutMs: number;
  noProgressTimeoutMs: number;
  onProgress?(fraction: number): void;
}
/** Mono. */
export interface Pcm {
  samples: Int16Array;
  sampleRate: 16000;
}
export interface Segment {
  text: string;
  noSpeechProb?: number;
  avgLogprob?: number;
}
export interface Transcript {
  language: string;
  languageProbability?: number;
  speechMs: number | null;
  segments: Segment[];
}
export type EngineError =
  | 'engine_missing'
  | 'model_invalid'
  | 'timeout'
  | 'no_progress'
  | 'crashed'
  | 'cancelled'
  /** Whisper only: the model path has characters outside printable ASCII, which whisper.cpp cannot open (D33). */
  | 'path_unsupported';
export interface SpeechEngine {
  readonly id: 'whisper' | 'parakeet' | 'fake';
  load(model: InstalledModel): Promise<Result<void, EngineError>>;
  transcribe(audio: Pcm, options: TranscribeOptions, signal: AbortSignal): Promise<Result<Transcript, EngineError>>;
  selfTest(): Promise<Result<{ cpuVariant: string | null; ms: number }, EngineError>>;
  dispose(): Promise<void>;
}
