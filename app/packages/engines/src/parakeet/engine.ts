// The Parakeet SpeechEngine (SPEC §3.3, §4.4.4), main side. The model runs in the speech host; this class frames the
// audio, matches answers to requests, and turns what can go wrong into EngineErrors:
//   abort → cancelled (the host's late answer is dropped), host died → crashed, deadline missed → timeout (and the
//   host is restarted, because a decode cannot be interrupted). After a restart the model is loaded again at once.
// Parakeet can neither be forced to a language nor report one (D21): the transcript carries the requested language,
// or '' for auto. It reports no progress and no per-segment scores.
import type {
  EngineError,
  InstalledModel,
  Pcm,
  SpeechEngine,
  Transcript,
  TranscribeOptions,
} from '@fluister/core/contracts/engine';
import type { Result } from '@fluister/core/contracts/types';
import { type FromHost, type ParakeetFiles, toFrames, type ToHost } from './protocol';

/** The running speech host as the engine sees it; desktop/src/main/speech-host.ts provides it. */
export interface SpeechHostLink {
  /** Posts a message to the running host. false when no host is running. */
  send(message: ToHost): boolean;
  /** Every valid message from the host. Returns an unsubscribe function. */
  onMessage(listener: (message: FromHost) => void): () => void;
  /** The host process is gone (crashed or killed); its pending requests will never be answered. */
  onExit(listener: () => void): () => void;
  /** A (re)started host is ready for requests. */
  onReady(listener: () => void): () => void;
  /** Resolves true once a host is ready, false if the host is stopped for good. */
  whenReady(): Promise<boolean>;
  /** Kills the running host so that a fresh one starts. */
  restart(): void;
}

export interface ParakeetEngineOptions {
  /** Absolute path of one of the model's files (as listed in InstalledModel.files), or null if it is not there. */
  resolveFile(model: InstalledModel, file: string): string | null;
  /** Absolute path of silero_vad.onnx for the self-test, or null to test Parakeet alone. */
  vadModel: string | null;
  /** onnxruntime threads (S1d: 4 on the demo laptop; S1a decides). */
  threads: number;
  timers?: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };
}

const PARTS: readonly (keyof ParakeetFiles)[] = ['encoder', 'decoder', 'joiner', 'tokens'];

/** Finds encoder, decoder, joiner and tokens among a model's files by name. */
export function parakeetFiles(model: InstalledModel, resolve: (file: string) => string | null): ParakeetFiles | null {
  const out: Partial<ParakeetFiles> = {};
  for (const part of PARTS) {
    const matches = model.files.filter((f) => {
      const base = f.split(/[\\/]/).pop()!.toLowerCase();
      return part === 'tokens' ? base === 'tokens.txt' : base.startsWith(`${part}.`) && base.endsWith('.onnx');
    });
    if (matches.length !== 1) return null;
    const abs = resolve(matches[0]!);
    if (abs === null) return null;
    out[part] = abs;
  }
  return out as ParakeetFiles;
}

type Answer = FromHost | null; // null: the host died first

export class ParakeetEngine implements SpeechEngine {
  readonly id = 'parakeet' as const;
  private nextId = 1;
  private readonly pending = new Map<number, (answer: Answer) => void>();
  private loaded: Extract<ToHost, { type: 'load' }> | null = null;
  /** The reload after a restart, while it runs. */
  private reloading: Promise<void> | null = null;
  private readonly unsubscribe: (() => void)[] = [];
  private readonly timers: NonNullable<ParakeetEngineOptions['timers']>;

  constructor(
    private readonly link: SpeechHostLink,
    private readonly options: ParakeetEngineOptions,
  ) {
    this.timers = options.timers ?? {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    };
    this.unsubscribe.push(
      link.onMessage((m) => {
        if (m.type === 'ready') return;
        const settle = this.pending.get(m.id);
        this.pending.delete(m.id);
        settle?.(m);
      }),
      link.onExit(() => {
        const waiting = [...this.pending.values()];
        this.pending.clear();
        for (const settle of waiting) settle(null);
      }),
      // §4.4.4: after a crash the host restarts and the model reloads, before the next dictation needs it.
      link.onReady(() => {
        if (this.loaded !== null && this.reloading === null) this.reloading = this.reload(this.loaded);
      }),
    );
  }

  async load(model: InstalledModel): Promise<Result<void, EngineError>> {
    this.loaded = null;
    if (model.engine !== 'parakeet') return { ok: false, error: 'model_invalid' };
    const files = parakeetFiles(model, (f) => this.options.resolveFile(model, f));
    if (files === null) return { ok: false, error: 'model_invalid' };
    const id = this.nextId++;
    const msg: ToHost = { type: 'load', id, files, vadModel: this.options.vadModel, threads: this.options.threads };
    const answer = await this.call(id, [msg]);
    if (answer?.type === 'loaded') {
      this.loaded = msg;
      return { ok: true, value: undefined };
    }
    return {
      ok: false,
      error: answer === null ? 'crashed' : answer.type === 'failed' ? loadError(answer.error) : 'crashed',
    };
  }

  async transcribe(
    audio: Pcm,
    options: TranscribeOptions,
    signal: AbortSignal,
  ): Promise<Result<Transcript, EngineError>> {
    if (signal.aborted) return { ok: false, error: 'cancelled' };
    await this.reloading;
    if (signal.aborted) return { ok: false, error: 'cancelled' };
    if (this.loaded === null) return { ok: false, error: 'model_invalid' };

    const id = this.nextId++;
    let stop: (error: EngineError) => void = () => undefined;
    const stopped = new Promise<EngineError>((resolve) => (stop = resolve));
    const onAbort = () => stop('cancelled');
    signal.addEventListener('abort', onAbort, { once: true });
    // The deadline outlives an abort: the caller's own limit of the same length (core's queue) fires first, and a
    // decode cannot be interrupted, so a host that still owes the answer when it passes is replaced by a fresh one.
    let expired = false;
    const timer = this.timers.setTimeout(() => {
      expired = true;
      stop('timeout');
      // Pending: the request reached the host and is unanswered. One still waiting for a host is never sent.
      if (this.pending.delete(id)) this.link.restart();
    }, options.timeoutMs);
    try {
      const abandoned = () => signal.aborted || expired;
      const call = this.call(id, toFrames(id, audio.samples), true, abandoned).then((a) => {
        // Answered, the host is gone, or the request was abandoned before it was sent.
        this.timers.clearTimeout(timer);
        return a;
      });
      const answer = await Promise.race([call, stopped]);
      // A cancel just drops the late answer.
      if (typeof answer === 'string') return { ok: false, error: answer };
      if (answer === null) return { ok: false, error: 'crashed' };
      if (answer.type !== 'transcribed') {
        return {
          ok: false,
          error: answer.type === 'failed' && answer.error === 'not_loaded' ? 'model_invalid' : 'crashed',
        };
      }
      const language = options.language === 'auto' ? '' : options.language;
      return {
        ok: true,
        value: { language, speechMs: null, segments: answer.text === '' ? [] : [{ text: answer.text }] },
      };
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  async selfTest(): Promise<Result<{ cpuVariant: string | null; ms: number }, EngineError>> {
    await this.reloading;
    if (this.loaded === null) return { ok: false, error: 'model_invalid' };
    const id = this.nextId++;
    const answer = await this.call(id, [{ type: 'selfTest', id }]);
    if (answer?.type === 'selfTested') return { ok: true, value: { cpuVariant: null, ms: answer.ms } };
    return { ok: false, error: 'crashed' };
  }

  async dispose(): Promise<void> {
    const wasLoaded = this.loaded !== null;
    this.loaded = null;
    for (const off of this.unsubscribe.splice(0)) off();
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const settle of waiting) settle(null);
    // Free the model's memory in the host; the host process itself belongs to speech-host.ts.
    if (wasLoaded) {
      const id = this.nextId++;
      this.link.send({ type: 'unload', id });
    }
  }

  private async reload(msg: Extract<ToHost, { type: 'load' }>): Promise<void> {
    // If the new host dies too, call() waits for the one after it (a few times, then the next request says crashed).
    for (let attempt = 0; attempt < 3 && this.loaded === msg; attempt++) {
      const id = this.nextId++;
      const answer = await this.call(id, [{ ...msg, id }], false);
      if (answer?.type === 'loaded') break;
      if (answer !== null) {
        // The host answered but could not load it: the model is gone or broken.
        if (this.loaded === msg) this.loaded = null;
        break;
      }
    }
    this.reloading = null;
  }

  /**
   * Sends the messages of request `id` once a host is ready; resolves with its answer, or null if the host died or the
   * request was cancelled while it waited (then nothing is sent).
   */
  private async call(
    id: number,
    messages: ToHost[],
    afterReload = true,
    cancelled: () => boolean = () => false,
  ): Promise<Answer> {
    if (!(await this.link.whenReady()) || cancelled()) return null;
    // A host that just came back reloads the model first; requests wait for that.
    while (afterReload && this.reloading !== null) {
      await this.reloading;
      if (cancelled()) return null;
      if (!(await this.link.whenReady()) || cancelled()) return null;
    }
    return new Promise<Answer>((resolve) => {
      this.pending.set(id, resolve);
      for (const m of messages) {
        if (!this.link.send(m)) {
          this.pending.delete(id);
          resolve(null);
          return;
        }
      }
    });
  }
}

function loadError(error: string): EngineError {
  return error === 'engine_missing' ? 'engine_missing' : error === 'crashed' ? 'crashed' : 'model_invalid';
}
