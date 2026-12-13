// The whisper.cpp SpeechEngine (SPEC §3.3, §4.4.3), in one of two modes:
//   server (default): a warm whisper-server on 127.0.0.1, started by load() and restarted on a model change or after
//     a crash; audio is posted from memory as WAV bytes; cancel closes the request (the server keeps the model).
//   cli (fallback): whisper-cli per segment, the audio in the dictation's audio folder, deleted in a finally (§2.3).
// Both: language always passed, progress from the -pp lines on stderr, a deadline (timeout) and a no-progress limit;
// on either the server is replaced by a fresh one, because a running decode cannot be interrupted any other way.
// Nothing here logs: stdout holds transcript text and stderr holds the user's paths (rule §2.1). Only parsed values
// (the CPU variant, progress) leave the process output.
import { type ChildProcess, spawn as nodeSpawn, type SpawnOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import type {
  EngineError,
  InstalledModel,
  Pcm,
  SpeechEngine,
  Transcript,
  TranscribeOptions,
} from '@fluister/core/contracts/engine';
import type { Result } from '@fluister/core/contracts/types';
import { cliArgs, inferenceFields, serverArgs, VERSION_ARGS, WHISPER_THREADS } from './args';
import { type EngineExe, resolveEngineExe } from './engine-path';
import {
  parseCliLanguage,
  parseCliText,
  parseCpuVariant,
  parseProgress,
  parseVerboseJson,
  parseVersion,
  saysModelFailed,
} from './parse';
import { engineEnv, isPathSupported, processLaunch, spawnOptions } from './process';
import { freeLoopbackPort, type HttpAnswer, postInference, ServerRequestError, serverReady } from './server-client';
import { encodeWav } from './wav';

/** The audio folder of §3.6 for the cli fallback (desktop/src/main/adapters/audio-folder.ts). */
export interface AudioFiles {
  /** Writes `bytes` to a new file in a fresh folder under the audio folder, runs `use` with its absolute path, and
   * deletes the folder in a `finally`. */
  withFile<T>(bytes: Uint8Array, use: (file: string) => Promise<T>): Promise<T>;
}

export type SpawnFn = (file: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface WhisperEngineOptions {
  mode: 'server' | 'cli';
  /** The engine folder: `<resources>/whisper` packaged, the pinned release in the dev cache otherwise. */
  engineDir: string;
  /** Absolute path of one of the model's files (as listed in InstalledModel.files), or null if it is not there. */
  resolveFile(model: InstalledModel, file: string): string | null;
  /** Required in cli mode. */
  audioFiles?: AudioFiles;
  threads?: number;
  /** The environment to start from (GGML_* is always removed). Default: process.env. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Tests start a fake engine through this. */
  spawn?: SpawnFn;
  /** How long a starting server may take to load its model and listen. Default 120 s. */
  readyTimeoutMs?: number;
  timers?: Timers;
}

interface LoadedModel {
  modelPath: string;
  cwd: string;
  modelArg: string;
}

const SELF_TEST_MS = 60_000;
const MAX_RESTARTS = 3;
const TAIL = 16_384;

/** A running engine process with its stderr read line by line. */
class EngineProcess {
  private stderrHead = '';
  private stderrTail = '';
  private partial = '';
  private exited = false;
  private readonly exitWaiters: (() => void)[] = [];
  onLine: ((line: string) => void) | null = null;
  onExit: ((code: number | null) => void) | null = null;
  readonly stdout: Buffer[] = [];
  spawnError: NodeJS.ErrnoException | null = null;

  constructor(readonly child: ChildProcess) {
    child.stdout?.on('data', (d: Buffer) => this.stdout.push(d));
    child.stderr?.on('data', (d: Buffer) => this.stderr(d.toString('utf8')));
    child.once('error', (e: NodeJS.ErrnoException) => {
      this.spawnError = e;
      this.ended(null);
    });
    child.once('exit', (code) => this.ended(code));
  }

  get alive(): boolean {
    return !this.exited;
  }

  /** stderr so far (its start, where the backend lines are, and its last part). Never logged. */
  get stderrText(): string {
    return `${this.stderrHead}\n${this.stderrTail}`;
  }

  private stderr(text: string): void {
    if (this.stderrHead.length < TAIL) this.stderrHead += text.slice(0, TAIL - this.stderrHead.length);
    this.stderrTail = (this.stderrTail + text).slice(-TAIL);
    const lines = (this.partial + text).split(/\r?\n/);
    this.partial = lines.pop() ?? '';
    for (const line of lines) this.onLine?.(line);
  }

  private ended(code: number | null): void {
    if (this.exited) return;
    this.exited = true;
    this.onExit?.(code);
    for (const w of this.exitWaiters.splice(0)) w();
  }

  whenExited(): Promise<void> {
    return this.exited ? Promise.resolve() : new Promise((resolve) => this.exitWaiters.push(resolve));
  }

  async kill(): Promise<void> {
    if (this.exited) return;
    this.child.kill();
    await this.whenExited();
  }
}

/** One running whisper-server. */
interface Server {
  proc: EngineProcess;
  port: number;
}

type Outcome<T> = { done: T } | { ok: false; error: EngineError };

export class WhisperEngine implements SpeechEngine {
  readonly id = 'whisper' as const;
  private model: LoadedModel | null = null;
  private server: Server | null = null;
  private starting: Promise<Result<void, EngineError>> | null = null;
  private failedStarts = 0;
  private cpuVariant: string | null = null;
  /** Requests run one at a time: progress lines on stderr cannot be told apart otherwise. */
  private queue: Promise<void> = Promise.resolve();
  private readonly spawnFn: SpawnFn;
  private readonly timers: Timers;
  private readonly env: Record<string, string>;
  private readonly threads: number;

  constructor(private readonly options: WhisperEngineOptions) {
    this.spawnFn = options.spawn ?? ((file, args, o) => nodeSpawn(file, args, o));
    this.timers = options.timers ?? {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    };
    this.env = engineEnv(options.env ?? process.env);
    this.threads = options.threads ?? WHISPER_THREADS;
    if (options.mode === 'cli' && options.audioFiles === undefined) throw new Error('cli mode needs audioFiles');
  }

  async load(model: InstalledModel): Promise<Result<void, EngineError>> {
    this.model = null;
    await this.stopServer();
    if (model.engine !== 'whisper') return { ok: false, error: 'model_invalid' };
    const bins = model.files.filter((f) => f.toLowerCase().endsWith('.bin'));
    if (bins.length !== 1) return { ok: false, error: 'model_invalid' };
    const modelPath = this.options.resolveFile(model, bins[0]!);
    if (modelPath === null || !isFile(modelPath)) return { ok: false, error: 'model_invalid' };
    // D33: whisper.cpp cannot open a path outside printable ASCII; refuse it before anything starts.
    if (!isPathSupported(modelPath)) return { ok: false, error: 'path_unsupported' };
    if (!this.exe(this.options.mode === 'server' ? 'whisper-server.exe' : 'whisper-cli.exe').ok) {
      return { ok: false, error: 'engine_missing' };
    }
    const launch = processLaunch(this.options.engineDir, modelPath);
    const loaded: LoadedModel = { modelPath, ...launch };
    this.model = loaded;
    if (this.options.mode === 'cli') return { ok: true, value: undefined };
    this.failedStarts = 0;
    const started = await this.startServer(loaded);
    if (!started.ok && this.model === loaded) this.model = null;
    return started;
  }

  transcribe(audio: Pcm, options: TranscribeOptions, signal: AbortSignal): Promise<Result<Transcript, EngineError>> {
    return this.serialised(signal, () =>
      this.options.mode === 'server'
        ? this.transcribeServer(audio, options, signal)
        : this.transcribeCli(audio, options, signal),
    );
  }

  async selfTest(): Promise<Result<{ cpuVariant: string | null; ms: number }, EngineError>> {
    const began = Date.now();
    if (this.model === null) return { ok: false, error: 'model_invalid' };
    const version = await this.version();
    if (!version.ok) return version;
    const silence: Pcm = { samples: new Int16Array(16000), sampleRate: 16000 };
    const r = await this.transcribe(
      silence,
      { language: 'en', quality: 'fast', timeoutMs: SELF_TEST_MS, noProgressTimeoutMs: SELF_TEST_MS },
      new AbortController().signal,
    );
    if (!r.ok) return r;
    return { ok: true, value: { cpuVariant: this.cpuVariant, ms: Date.now() - began } };
  }

  async dispose(): Promise<void> {
    this.model = null;
    await this.stopServer();
  }

  // ---- helpers ----

  private exe(name: EngineExe) {
    return resolveEngineExe(this.options.engineDir, name);
  }

  private start(name: EngineExe, args: readonly string[], cwd: string): EngineProcess | null {
    const exe = this.exe(name);
    if (!exe.ok) return null;
    return new EngineProcess(this.spawnFn(exe.value, args, spawnOptions(cwd, this.env)));
  }

  /** Runs `fn` after the requests before it; a request cancelled while it waits never starts. */
  private serialised<T>(
    signal: AbortSignal,
    fn: () => Promise<Result<T, EngineError>>,
  ): Promise<Result<T, EngineError>> {
    const before = this.queue;
    const run = (async (): Promise<Result<T, EngineError>> => {
      if (signal.aborted) return { ok: false, error: 'cancelled' };
      const aborted = new Promise<'aborted'>((resolve) =>
        signal.addEventListener('abort', () => resolve('aborted'), { once: true }),
      );
      if ((await Promise.race([before, aborted])) === 'aborted') return { ok: false, error: 'cancelled' };
      if (signal.aborted) return { ok: false, error: 'cancelled' };
      return fn();
    })();
    // The next request waits for this one to finish, even when this one returned early because it was cancelled.
    this.queue = Promise.all([before, run]).then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async version(): Promise<Result<string, EngineError>> {
    const proc = this.start('whisper-cli.exe', VERSION_ARGS, this.options.engineDir);
    if (proc === null) return { ok: false, error: 'engine_missing' };
    const ended = await this.race(proc, 10_000, new AbortController().signal, null);
    if ('error' in ended) {
      await proc.kill();
      return ended;
    }
    if (proc.spawnError !== null) return { ok: false, error: 'engine_missing' };
    const v = parseVersion(Buffer.concat(proc.stdout).toString('utf8'));
    return v === null || proc.child.exitCode !== 0 ? { ok: false, error: 'crashed' } : { ok: true, value: v };
  }

  /**
   * Waits for `proc` to exit, or for the abort / the deadline / the no-progress limit (null: none), whichever comes
   * first. Progress lines reset the no-progress timer and go to `onProgress`.
   */
  private race(
    proc: EngineProcess,
    deadlineMs: number,
    signal: AbortSignal,
    noProgressMs: number | null,
    onProgress?: (fraction: number) => void,
    until: Promise<void> = proc.whenExited(),
  ): Promise<Outcome<void>> {
    return new Promise((resolve) => {
      let settled = false;
      let quiet: unknown = null;
      const finish = (o: Outcome<void>) => {
        if (settled) return;
        settled = true;
        this.timers.clearTimeout(deadline);
        if (quiet !== null) this.timers.clearTimeout(quiet);
        signal.removeEventListener('abort', onAbort);
        proc.onLine = null;
        resolve(o);
      };
      const armQuiet = () => {
        if (noProgressMs === null) return;
        if (quiet !== null) this.timers.clearTimeout(quiet);
        quiet = this.timers.setTimeout(() => finish({ ok: false, error: 'no_progress' }), noProgressMs);
      };
      const deadline = this.timers.setTimeout(() => finish({ ok: false, error: 'timeout' }), deadlineMs);
      const onAbort = () => finish({ ok: false, error: 'cancelled' });
      signal.addEventListener('abort', onAbort, { once: true });
      let last = 0;
      proc.onLine = (line) => {
        const f = parseProgress(line);
        if (f === null) return;
        armQuiet();
        if (f >= last) {
          last = f;
          onProgress?.(f);
        }
      };
      armQuiet();
      if (signal.aborted) onAbort();
      until.then(
        () => finish({ done: undefined }),
        () => finish({ done: undefined }),
      );
    });
  }

  // ---- server mode ----

  private startServer(model: LoadedModel): Promise<Result<void, EngineError>> {
    // The attempt never rejects: callers await it, or run it with `void` (serverDied), and a throw (a spawn that throws
    // synchronously, say) must become 'crashed' rather than an unhandled rejection.
    const attempt = (async (): Promise<Result<void, EngineError>> => {
      const port = await freeLoopbackPort();
      const proc = this.start(
        'whisper-server.exe',
        serverArgs({ modelArg: model.modelArg, port, threads: this.threads }),
        model.cwd,
      );
      if (proc === null) return { ok: false, error: 'engine_missing' };
      const readyCtl = new AbortController();
      const ready = (async () => {
        while (proc.alive && !readyCtl.signal.aborted) {
          if (await serverReady(port, readyCtl.signal)) return;
          await new Promise<void>((r) => this.timers.setTimeout(r, 100));
        }
      })();
      const ended = await this.race(
        proc,
        this.options.readyTimeoutMs ?? 120_000,
        readyCtl.signal,
        null,
        undefined,
        Promise.race([ready, proc.whenExited()]),
      );
      readyCtl.abort();
      if ('error' in ended || !proc.alive || this.model !== model) {
        const error: EngineError =
          proc.spawnError !== null
            ? 'engine_missing'
            : 'error' in ended
              ? ended.error
              : this.model !== model
                ? 'cancelled'
                : saysModelFailed(proc.stderrText)
                  ? 'model_invalid'
                  : 'crashed';
        await proc.kill();
        return { ok: false, error };
      }
      this.cpuVariant = parseCpuVariant(proc.stderrText) ?? this.cpuVariant;
      const server: Server = { proc, port };
      this.server = server;
      proc.onExit = () => this.serverDied(server);
      return { ok: true, value: undefined };
    })().catch((): Result<void, EngineError> => ({ ok: false, error: 'crashed' }));
    this.starting = attempt;
    void attempt.finally(() => {
      if (this.starting === attempt) this.starting = null;
    });
    return attempt;
  }

  /** The server ended without being asked to: start a fresh one at once (warm), a few times in a row at most. */
  private serverDied(server: Server): void {
    if (this.server !== server) return;
    this.server = null;
    const model = this.model;
    if (model === null || this.failedStarts >= MAX_RESTARTS) return;
    this.failedStarts++;
    void this.startServer(model);
  }

  private async stopServer(): Promise<void> {
    const starting = this.starting;
    if (starting !== null) await starting.catch(() => undefined);
    const server = this.server;
    this.server = null;
    if (server !== null) {
      server.proc.onExit = null;
      await server.proc.kill();
    }
  }

  /** Replaces a server that missed a deadline or went quiet (its decode cannot be stopped otherwise). */
  private async replaceServer(server: Server): Promise<void> {
    if (this.server === server) {
      this.server = null;
      server.proc.onExit = null;
    }
    await server.proc.kill();
    if (this.model !== null && this.server === null && this.starting === null) void this.startServer(this.model);
  }

  private async serverFor(): Promise<Result<Server, EngineError>> {
    const model = this.model;
    if (model === null) return { ok: false, error: 'model_invalid' };
    if (this.starting !== null) await this.starting;
    if (this.server !== null && this.server.proc.alive) return { ok: true, value: this.server };
    if (this.model !== model) return { ok: false, error: 'model_invalid' };
    const started = await this.startServer(model);
    if (!started.ok) return { ok: false, error: started.error === 'model_invalid' ? 'model_invalid' : 'crashed' };
    return this.server !== null ? { ok: true, value: this.server } : { ok: false, error: 'crashed' };
  }

  private async transcribeServer(
    audio: Pcm,
    options: TranscribeOptions,
    signal: AbortSignal,
  ): Promise<Result<Transcript, EngineError>> {
    const got = await this.serverFor();
    if (!got.ok) return got;
    if (signal.aborted) return { ok: false, error: 'cancelled' };
    const server = got.value;
    const request = new AbortController();
    const reply: { answer: HttpAnswer | null } = { answer: null };
    const posted = postInference(
      server.port,
      inferenceFields({ language: options.language, quality: options.quality }),
      encodeWav(audio),
      request.signal,
    ).then(
      (a) => {
        reply.answer = a;
      },
      (e: unknown) => {
        if (!(e instanceof ServerRequestError)) throw e;
      },
    );
    const outcome = await this.race(
      server.proc,
      options.timeoutMs,
      signal,
      options.noProgressTimeoutMs,
      options.onProgress,
      Promise.race([posted, server.proc.whenExited()]),
    );
    if ('error' in outcome) {
      request.abort();
      if (outcome.error === 'timeout' || outcome.error === 'no_progress') await this.replaceServer(server);
      return outcome;
    }
    const answer = reply.answer;
    if (answer === null) {
      // The connection broke: the server died (serverDied restarts it) or it closed on us.
      request.abort();
      if (server.proc.alive) await this.replaceServer(server);
      return { ok: false, error: 'crashed' };
    }
    const { status, body } = answer;
    if (status !== 200) return { ok: false, error: 'crashed' };
    const parsed = parseVerboseJson(body);
    if (!parsed.ok) return { ok: false, error: 'crashed' };
    this.failedStarts = 0;
    return { ok: true, value: withLanguage(parsed.value, options) };
  }

  // ---- cli mode ----

  private async transcribeCli(
    audio: Pcm,
    options: TranscribeOptions,
    signal: AbortSignal,
  ): Promise<Result<Transcript, EngineError>> {
    const model = this.model;
    if (model === null) return { ok: false, error: 'model_invalid' };
    return this.options.audioFiles!.withFile(encodeWav(audio), async (wavPath) => {
      const args = cliArgs({
        modelArg: model.modelArg,
        wavPath,
        language: options.language,
        quality: options.quality,
        threads: this.threads,
      });
      const proc = this.start('whisper-cli.exe', args, model.cwd);
      if (proc === null) return { ok: false, error: 'engine_missing' };
      const outcome = await this.race(proc, options.timeoutMs, signal, options.noProgressTimeoutMs, options.onProgress);
      if ('error' in outcome) {
        // Wait for the exit, so the file is no longer open when the folder is deleted.
        await proc.kill();
        return outcome;
      }
      if (proc.spawnError !== null) return { ok: false, error: 'engine_missing' };
      const stderr = proc.stderrText;
      this.cpuVariant = parseCpuVariant(stderr) ?? this.cpuVariant;
      // A failed run is a crash, whatever it printed: the model was checked at load, and its stderr is never shown.
      if (proc.child.exitCode !== 0) return { ok: false, error: 'crashed' };
      const parsed = parseCliText(Buffer.concat(proc.stdout).toString('utf8'));
      if (!parsed.ok) return { ok: false, error: 'crashed' };
      const detected = options.language === 'auto' ? parseCliLanguage(stderr) : null;
      const transcript: Transcript = { language: detected?.language ?? '', speechMs: null, segments: parsed.value };
      if (detected !== null) transcript.languageProbability = detected.probability;
      return { ok: true, value: withLanguage(transcript, options) };
    });
  }
}

/** A forced language is the transcript's language; for auto, whatever whisper detected ('' if it said nothing). */
function withLanguage(t: Transcript, options: TranscribeOptions): Transcript {
  return options.language === 'auto' ? t : { ...t, language: options.language };
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}
