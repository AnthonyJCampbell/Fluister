// SPEC §3.3, other ports: implemented in desktop/src/main/adapters (or core), faked in core tests. Frozen after S3.
import type { EngineError } from './engine';
import type { ErrorCode } from './errors';
import type { LogEvent } from './log-events';
import type { Language, Result } from './types';

export interface Recorder {
  listDevices(): Promise<{ id: string; label: string }[]>;
  start(
    dictationId: string,
    device: { id: string | null; label: string | null },
  ): Promise<Result<{ usedFallback: boolean; fallbackLabel: string | null }, 'mic_denied' | 'mic_unavailable'>>;
  on(event: 'firstFrame' | 'lost', cb: () => void): () => void;
  /** 16 kHz mono, about every 100 ms. */
  onFrames(cb: (samples: Int16Array) => void): () => void;
  /** At most 30 per second. */
  onLevel(cb: (peakDbfs: number) => void): () => void;
  stop(): Promise<Result<{ durationMs: number; peakDbfs: number }, 'no_audio'>>;
  cancel(): Promise<void>;
}
export interface VadStream {
  push(samples: Int16Array): VadEvent[];
  flush(): VadEvent[];
  dispose(): void;
}
export type VadEvent = { kind: 'speechStart' | 'speechEnd'; atMs: number };
export interface Vad {
  createStream(): Promise<VadStream>;
}
/** The state machine talks to the pipeline (§4.4.2) only through this port. */
export interface Transcriber {
  begin(dictationId: string, options: { language: Language; quality: 'fast' | 'accurate'; live: boolean }): void;
  push(samples: Int16Array): void;
  finish(
    signal: AbortSignal,
    onProgress?: (fraction: number) => void,
  ): Promise<Result<{ text: string; language: string; cutShort: EngineError | null }, 'no_speech' | EngineError>>;
  abort(): void;
  /** Clock time of the last frame heard as speech; null before any (§4.1). */
  lastSpeechAt(): number | null;
}
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): () => void;
}
/** Paths are relative to a root the adapter owns. Writes reject with FileError { code: 'disk_full' | 'io' }. */
export interface FileStore {
  read(path: string): Promise<Uint8Array | null>;
  writeAtomic(path: string, data: Uint8Array): Promise<void>;
  append(path: string, data: Uint8Array): Promise<void>;
  /** null = missing. */
  size(path: string): Promise<number | null>;
  /** Bytes free on the root's volume. */
  freeSpace(): Promise<number | null>;
  remove(path: string): Promise<void>;
  removeDir(path: string): Promise<void>;
  list(dir: string): Promise<string[]>;
  rename(from: string, to: string): Promise<void>;
}
/** What FileStore writes reject with. The message is fixed text, so it may be logged (rule §2.1). */
export class FileError extends Error {
  constructor(readonly code: 'disk_full' | 'io') {
    super(`file ${code}`);
    this.name = 'FileError';
  }
}
export interface Hasher {
  sha256(): { update(chunk: Uint8Array): void; digest(): string /* lowercase hex */ };
}
export interface Crypto {
  available(): Promise<boolean>;
  encrypt(s: string): Promise<Uint8Array>;
  decrypt(b: Uint8Array): Promise<string>;
}
/** The body of a response. `status` is 206 when the server honoured `from` (the body is the rest of the file) and
 * 200 when it sent the whole file (a server that ignores Range, or `from` absent). */
export type HttpBody = AsyncIterable<Uint8Array> & { readonly status: 200 | 206 };
export interface Http {
  /** `from`: resume at this byte offset (sent as `Range: bytes=<from>-`). `onBytes` counts bytes of this response
   * only, and `total` is this response's length (the rest of the file after a 206). */
  get(
    url: string,
    opts: { signal: AbortSignal; from?: number; onBytes(n: number, total: number | null): void },
  ): Promise<Result<HttpBody, 'network' | 'http_status' | 'redirect_not_https'>>;
}
export interface Logger {
  event(name: LogEvent, fields?: Record<string, LogValue>): void;
  error(code: ErrorCode, err?: unknown): void;
}
export type LogValue = string | number | boolean | null;
