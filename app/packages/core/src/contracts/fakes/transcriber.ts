// Transcriber fake for the state machine tests (S6) and the walking skeleton (S16a). The result is scripted with
// setResult; `hold()` keeps finish() pending until release(), so tests can act while it is "transcribing".
// `speechAt` is what lastSpeechAt() returns (S32: the machine's silence stop reads it).
import type { EngineError } from '../engine';
import type { Transcriber } from '../ports';
import type { Language, Result } from '../types';

type FinishResult = Result<{ text: string; language: string; cutShort: EngineError | null }, 'no_speech' | EngineError>;

export class FakeTranscriber implements Transcriber {
  /** The current dictation, or null. */
  dictationId: string | null = null;
  options: { language: Language; quality: 'fast' | 'accurate'; live: boolean } | null = null;
  /** Samples pushed for the current dictation. */
  pushedSamples = 0;
  readonly calls: ('begin' | 'push' | 'finish' | 'abort')[] = [];
  /** What lastSpeechAt() returns; tests set it. begin() resets it to null. */
  speechAt: number | null = null;

  private result: { text: string; cutShort: EngineError | null } | 'no_speech' | EngineError = {
    text: 'Hello from the fake.',
    cutShort: null,
  };
  private gate: Promise<void> | null = null;
  private openGate: (() => void) | null = null;
  private aborted = false;

  /** Text, `no_speech` or an engine error for the next finish(); with text, `cutShort` (§4.1 "Cut short"). */
  setResult(result: string | 'no_speech' | EngineError, cutShort: EngineError | null = null): void {
    this.result = isError(result) ? result : { text: result, cutShort };
  }

  /** finish() waits until release() is called. */
  hold(): void {
    this.gate = new Promise((resolve) => {
      this.openGate = resolve;
    });
  }

  release(): void {
    this.openGate?.();
    this.gate = null;
    this.openGate = null;
  }

  begin(dictationId: string, options: { language: Language; quality: 'fast' | 'accurate'; live: boolean }): void {
    this.calls.push('begin');
    this.dictationId = dictationId;
    this.options = { ...options };
    this.pushedSamples = 0;
    this.speechAt = null;
    this.aborted = false;
  }

  push(samples: Int16Array): void {
    this.calls.push('push');
    if (this.dictationId !== null) this.pushedSamples += samples.length;
  }

  async finish(signal: AbortSignal, onProgress?: (fraction: number) => void): Promise<FinishResult> {
    this.calls.push('finish');
    const language = this.options?.language === 'nl' ? 'nl' : 'en';
    if (this.gate !== null) await Promise.race([this.gate, aborted(signal)]);
    if (signal.aborted || this.aborted) return this.done({ ok: false, error: 'cancelled' });
    onProgress?.(1);
    const r = this.result;
    if (r === 'no_speech' || typeof r === 'string') return this.done({ ok: false, error: r });
    return this.done({ ok: true, value: { text: r.text, language, cutShort: r.cutShort } });
  }

  abort(): void {
    this.calls.push('abort');
    this.aborted = true;
    this.release();
  }

  lastSpeechAt(): number | null {
    return this.speechAt;
  }

  private done(r: FinishResult): FinishResult {
    this.dictationId = null;
    this.pushedSamples = 0;
    return r;
  }
}

const ENGINE_ERRORS: readonly string[] = [
  'engine_missing',
  'model_invalid',
  'timeout',
  'no_progress',
  'crashed',
  'cancelled',
  'path_unsupported',
];

function isError(x: string): x is 'no_speech' | EngineError {
  return x === 'no_speech' || ENGINE_ERRORS.includes(x);
}

function aborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}
