// Test hook (SPEC §3.4): in test mode main.ts starts the app on the fakes (platform, engine, VAD, recorder, clock) and
// exposes globalThis.__fluisterTest, which Playwright reaches with electronApp.evaluate. Never started when packaged
// (isTestMode is false there; e2e/packaged/testhook.packaged.test.ts checks the log).
// Real in test mode: the settings and history files (in the test root, history encrypted with safeStorage), the
// logger, the tray and the overlay window, which is created on first use so the app starts with no window.
// Time comes from a FakeClock: nothing timed happens until a test calls advanceClock(ms).
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { EngineError, InstalledModel } from '@fluister/core/contracts/engine';
import type { MessageCode } from '@fluister/core/contracts/errors';
import { FakeClock, FakeRecorder } from '@fluister/core/contracts/fakes/index';
import type { Vad, VadStream } from '@fluister/core/contracts/ports';
import type { ForegroundTarget, HotkeyId, Language } from '@fluister/core/contracts/types';
import type { DictationState } from '@fluister/core/dictation/index';
import { FileHistoryStore, HISTORY_FILE } from '@fluister/core/history/store';
import type { FlushableLogger } from '@fluister/core/log/index';
import { FileSettingsStore } from '@fluister/core/settings/store';
import { FakeSpeechEngine, FakeVad } from '@fluister/engines/fake/index';
import { createFakePlatform } from '@fluister/platform/fake/index';
import type { Crypto } from '@fluister/core/contracts/ports';
import { createOverlayModel } from '../overlay/model';
import type { OverlayView } from '../shared/ipc/overlay';
import { NodeFileStore } from './adapters/fs';
import { createApp, type AppStatus, type CueName, type FluisterApp, type OverlayPort } from './app';

export const TEST_HOOK_KEY = '__fluisterTest';

/** Amplitude of the fake microphone's tone while "speaking" (about −10 dBFS); 0 while silent. */
const SPEAKING_AMPLITUDE = 10_000;
/** advanceClock moves time in steps of this size and lets promises settle between steps. */
const CLOCK_STEP_MS = 100;
/** The model id the fake engine "has installed". */
export const TEST_MODEL_ID = 'parakeet-tdt-0.6b-v3-int8';

export type VadFailure = 'create' | 'push' | 'flush' | null;

export interface FluisterTestHook {
  // ---- §3.4 ----
  pressHotkey(id: HotkeyId): boolean;
  releaseHotkey(id: HotkeyId): boolean;
  /** Text for every following engine run, or an engine error. */
  setTranscript(result: string | EngineError): void;
  setForeground(target: ForegroundTarget | null): void;
  /** Whether the fake microphone delivers frames at all (false: the first-frame timer runs out). */
  setMicFrames(on: boolean): void;
  pastedTexts(): string[];
  clipboardWrites(): { text: string; reason: 'paste' | 'restore' | 'copy' }[];
  state(): DictationState;
  flushLogs(): Promise<void>;
  // ---- S16a additions, needed because test mode runs on a fake clock ----
  /** Moves the fake clock forward, in 100 ms steps, letting pending promises settle after each step. */
  advanceClock(ms: number): Promise<void>;
  /** true: the microphone hears speech (a tone); false: it delivers silent frames. */
  setMicSpeaking(on: boolean): void;
  /** Every view the overlay was asked to show, in order (S17's overlay model). */
  overlayViews(): OverlayView[];
  /** How many times the engine was asked to transcribe, and in which machine state each call started. */
  engineCalls(): DictationState[];
  // ---- S16 additions ----
  /** Makes the VAD throw in the given call from now on (null: healthy again), with this error message. */
  setVadFailure(where: VadFailure, message?: string): void;
  /** Makes the engine throw an Error with this message on every run (null: normal again). */
  setEngineThrows(message: string | null): void;
  /** What other apps put on the (fake) clipboard. */
  setClipboard(text: string): void;
  /** The paste's key injection fails, so the machine copies instead (§4.1 deliver error). */
  setPasteFails(on: boolean): void;
  /** The clipboard is busy: copies fail. */
  setClipboardBusy(on: boolean): void;
  /** Pretends a screen reader is running (§5.6). */
  setAccessibility(on: boolean): void;
  cues(): CueName[];
  notifications(): MessageCode[];
  status(): AppStatus;
  trayItems(): { id: string; label: string; enabled: boolean }[];
  copyLast(): Promise<void>;
  setLanguage(language: Language): Promise<void>;
  /** Writes garbage over the history file and loads it again (§8.5 "corrupt history"). */
  corruptHistory(): Promise<void>;
  historyCount(): number;
  setHistoryLimit(limit: 0 | 100 | 500): Promise<void>;
  /** How many times a second instance was started (§3.6: it opens Settings and exits). */
  secondInstances(): number;
  /** Pid of the speech host started with FLUISTER_TEST_SPEECH_HOST=1, or null. */
  speechHostPid(): number | null;
  /** Electron's overlay window was created (it is created on first use). */
  overlayWindowCreated(): boolean;
  /** From now on quit gets stuck: its clean-up never resolves and app.quit() does not end the process. */
  hangQuit(): void;
}

export interface TestAppOptions {
  logger: FlushableLogger;
  /** Root of the settings and history FileStore (`<userData>/v2` in the test root). */
  userDataV2: string;
  crypto: Crypto;
  env: Readonly<Record<string, string | undefined>>;
  /** Creates the real overlay window; called on first use. */
  createOverlay(): OverlayPort;
  onStatus(status: AppStatus): void;
  trayItems(): { id: string; label: string; enabled: boolean }[];
  secondInstances(): number;
  speechHostPid(): number | null;
  hangQuit(): void;
}

export interface TestApp {
  app: FluisterApp;
  clock: FakeClock;
}

/** A VAD that fails where the hook says, wrapping the fake. */
function failingVad(inner: Vad, failure: () => VadFailure, message: () => string): Vad {
  const boom = () => new Error(message());
  return {
    async createStream(): Promise<VadStream> {
      if (failure() === 'create') throw boom();
      const s = await inner.createStream();
      return {
        push: (samples) => {
          if (failure() === 'push') throw boom();
          return s.push(samples);
        },
        flush: () => {
          if (failure() === 'flush') throw boom();
          return s.flush();
        },
        dispose: () => s.dispose(),
      };
    },
  };
}

/** Builds the fakes, starts createApp on them and installs the hook. Resolves once the hook is in place. */
export async function startTestApp(options: TestAppOptions): Promise<TestApp> {
  const clock = new FakeClock(Date.now());
  const platform = createFakePlatform();
  const recorder = new FakeRecorder(clock);
  const engine = new FakeSpeechEngine();
  const { logger } = options;
  const views: OverlayView[] = [];
  const engineStates: DictationState[] = [];
  const cues: CueName[] = [];
  const notes: MessageCode[] = [];
  let vadFailure: VadFailure = null;
  let vadMessage = 'test VAD failure';
  let engineThrows: string | null = null;
  let accessibility = false;
  let app: FluisterApp | null = null;

  // Record the machine state at each engine call, to prove live segments run while still recording.
  const transcribe = engine.transcribe.bind(engine);
  engine.transcribe = (audio, opts, signal) => {
    engineStates.push(app?.machine.state() ?? 'idle');
    if (engineThrows !== null) return Promise.reject(new Error(engineThrows));
    return transcribe(audio, opts, signal);
  };

  // S17's overlay model records every view; the real window follows, created on first use.
  // Like S17's window, a hidden view waits a tick: the machine goes idle and sends its end message in the same turn,
  // and that hide never reaches the screen.
  let seq = 0;
  const mirror = createOverlayModel(clock, (view) => {
    const mine = ++seq;
    if (view.kind !== 'hidden') views.push(view);
    else
      setImmediate(() => {
        if (seq === mine) views.push(view);
      });
  });
  let real: OverlayPort | null = null;
  const window = (): OverlayPort => (real ??= options.createOverlay());
  const overlay: OverlayPort = {
    begin() {
      mirror.begin();
      window().begin?.();
    },
    show(view, showMs) {
      mirror.show(view, showMs);
      window().show(view, showMs);
    },
    idle() {
      mirror.idle();
      real?.idle?.();
    },
    level(db) {
      real?.level?.(db);
    },
  };

  const files = new NodeFileStore(options.userDataV2);
  const settings = new FileSettingsStore(files, clock);
  // Created by createApp once the settings are loaded; the hook reads it afterwards.
  let history!: FileHistoryStore;
  const noModel = options.env['FLUISTER_TEST_NO_MODEL'] === '1';

  app = await createApp({
    platform,
    engine,
    vad: failingVad(
      new FakeVad(),
      () => vadFailure,
      () => vadMessage,
    ),
    recorder,
    clock,
    logger,
    settings,
    history: (limit) => (history = new FileHistoryStore(files, options.crypto, limit)),
    overlay,
    findModel: async (id): Promise<InstalledModel | null> =>
      noModel ? null : { id, engine: 'parakeet', files: [], builtIn: true },
    measuredRtf: () => null,
    newId: () => randomUUID(),
    playCue: (cue) => cues.push(cue),
    accessibility: () => accessibility,
    notify: (code) => notes.push(code),
    onStatus: options.onStatus,
  });
  const running = app;

  const hook: FluisterTestHook = {
    pressHotkey: (id) => platform.control.press(id),
    releaseHotkey: (id) => platform.control.release(id),
    setTranscript: (result) => engine.setTranscript(result),
    setForeground: (target) => platform.control.setForeground(target),
    setMicFrames(on) {
      recorder.micFrames = on;
    },
    pastedTexts: () => platform.control.pasted.map((p) => p.text),
    clipboardWrites: () => platform.control.clipboardWrites.map((w) => ({ text: w.text, reason: w.reason })),
    state: () => running.machine.state(),
    flushLogs: () => logger.flush(),
    async advanceClock(ms) {
      for (let left = ms; left > 0; left -= CLOCK_STEP_MS) {
        clock.advance(Math.min(CLOCK_STEP_MS, left));
        await settle();
      }
      await settle();
    },
    setMicSpeaking(on) {
      recorder.amplitude = on ? SPEAKING_AMPLITUDE : 0;
    },
    overlayViews: () => structuredClone(views),
    engineCalls: () => [...engineStates],
    setVadFailure(where, message) {
      vadFailure = where;
      if (message !== undefined) vadMessage = message;
    },
    setEngineThrows(message) {
      engineThrows = message;
    },
    setClipboard(text) {
      platform.control.clipboard = text;
    },
    setPasteFails(on) {
      platform.control.injectFails = on;
    },
    setClipboardBusy(on) {
      platform.control.clipboardBusy = on;
    },
    setAccessibility(on) {
      accessibility = on;
    },
    cues: () => [...cues],
    notifications: () => [...notes],
    status: () => running.status(),
    trayItems: () => options.trayItems(),
    copyLast: () => running.copyLast(),
    setLanguage: (language) => running.setLanguage(language),
    async corruptHistory() {
      await writeFile(path.join(options.userDataV2, HISTORY_FILE), 'not an encrypted history file');
      await history.load();
    },
    historyCount: () => history.list().length,
    async setHistoryLimit(limit) {
      await settings.update({ history: { limit } });
      await history.setLimit(limit);
    },
    secondInstances: () => options.secondInstances(),
    speechHostPid: () => options.speechHostPid(),
    overlayWindowCreated: () => real !== null,
    hangQuit: () => options.hangQuit(),
  };
  Object.defineProperty(globalThis, TEST_HOOK_KEY, { value: hook, enumerable: false });
  return { app: running, clock };
}

/** Lets queued promise continuations and I/O callbacks run (two macrotask turns). */
async function settle(): Promise<void> {
  for (let i = 0; i < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}
