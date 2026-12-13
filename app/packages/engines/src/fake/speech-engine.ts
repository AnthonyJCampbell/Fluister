// Fake SpeechEngine (SPEC §3.3). The transcript is scripted with setTranscript (the test hook's setTranscript, §3.4);
// `hang` keeps transcribe() pending until the signal aborts, for cancel and timeout tests.
import type {
  EngineError,
  InstalledModel,
  Pcm,
  Result,
  SpeechEngine,
  Transcript,
  TranscribeOptions,
} from '@fluister/core/contracts/index';

const ENGINE_ERRORS: readonly EngineError[] = [
  'engine_missing',
  'model_invalid',
  'timeout',
  'no_progress',
  'crashed',
  'cancelled',
  'path_unsupported',
];

export interface TranscribeCall {
  samples: number;
  language: TranscribeOptions['language'];
  quality: TranscribeOptions['quality'];
  timeoutMs: number;
}

export class FakeSpeechEngine implements SpeechEngine {
  readonly id = 'fake' as const;
  /** The loaded model, or null. */
  model: InstalledModel | null = null;
  /** Keep transcribe() pending until its signal aborts. */
  hang = false;
  /** What load() and selfTest() return. */
  loadError: EngineError | null = null;
  readonly calls: TranscribeCall[] = [];
  disposed = false;

  private next: { text: string } | EngineError = { text: 'Hello from the fake engine.' };

  /** Text for every following transcribe(), or an engine error. */
  setTranscript(result: string | EngineError): void {
    this.next = (ENGINE_ERRORS as readonly string[]).includes(result) ? (result as EngineError) : { text: result };
  }

  async load(model: InstalledModel): Promise<Result<void, EngineError>> {
    if (this.loadError !== null) return { ok: false, error: this.loadError };
    this.model = { ...model, files: [...model.files] };
    this.disposed = false;
    return { ok: true, value: undefined };
  }

  async transcribe(
    audio: Pcm,
    options: TranscribeOptions,
    signal: AbortSignal,
  ): Promise<Result<Transcript, EngineError>> {
    this.calls.push({
      samples: audio.samples.length,
      language: options.language,
      quality: options.quality,
      timeoutMs: options.timeoutMs,
    });
    if (this.model === null || this.disposed) return { ok: false, error: 'engine_missing' };
    if (this.hang) await untilAborted(signal);
    if (signal.aborted) return { ok: false, error: 'cancelled' };
    options.onProgress?.(0.5);
    await Promise.resolve();
    if (signal.aborted) return { ok: false, error: 'cancelled' };
    options.onProgress?.(1);
    const next = this.next;
    if (typeof next === 'string') return { ok: false, error: next };
    const text = next.text.trim();
    return {
      ok: true,
      value: {
        language: options.language === 'auto' ? 'en' : options.language,
        languageProbability: 0.99,
        speechMs: Math.round(audio.samples.length / 16),
        segments: text === '' ? [] : [{ text: next.text, noSpeechProb: 0.01, avgLogprob: -0.2 }],
      },
    };
  }

  async selfTest(): Promise<Result<{ cpuVariant: string | null; ms: number }, EngineError>> {
    if (this.loadError !== null) return { ok: false, error: this.loadError };
    return { ok: true, value: { cpuVariant: null, ms: 1 } };
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.model = null;
  }
}

function untilAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}
