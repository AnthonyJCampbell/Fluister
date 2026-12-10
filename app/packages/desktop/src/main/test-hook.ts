// Test hook (SPEC §3.4): in test mode main.ts starts the app on fakes and exposes globalThis.__fluisterTest, which
// Playwright reaches with electronApp.evaluate. Never started when packaged (isTestMode is false there).
// Time in test mode comes from a FakeClock: nothing timed happens until a test calls advanceClock(ms).
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import type { EngineError, InstalledModel } from '@fluister/core/contracts/engine';
import { FakeClock, FakeHistoryStore, FakeRecorder, FakeSettingsStore } from '@fluister/core/contracts/fakes/index';
import type { ForegroundTarget, HotkeyId } from '@fluister/core/contracts/types';
import type { DictationState } from '@fluister/core/dictation/index';
import { createLogger } from '@fluister/core/log/index';
import { FakeSpeechEngine, FakeVad } from '@fluister/engines/fake/index';
import { createFakePlatform } from '@fluister/platform/fake/index';
import { createLogSink } from './adapters/log-sink';
import { createApp, type FluisterApp, type OverlayView } from './app';

export const TEST_HOOK_KEY = '__fluisterTest';

/** Amplitude of the fake microphone's tone while "speaking" (about −10 dBFS); 0 while silent. */
const SPEAKING_AMPLITUDE = 10_000;
/** advanceClock moves time in steps of this size and lets promises settle between steps. */
const CLOCK_STEP_MS = 100;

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
  /** Every view the stub overlay was asked to show, in order. */
  overlayViews(): OverlayView[];
  /** How many times the engine was asked to transcribe, and in which machine state each call started. */
  engineCalls(): DictationState[];
}

export interface TestAppOptions {
  logsDir: string;
}

/** Builds the fakes, starts createApp on them and installs the hook. Resolves once the hook is in place. */
export async function startTestApp(options: TestAppOptions): Promise<FluisterApp> {
  const clock = new FakeClock(Date.now());
  const platform = createFakePlatform();
  const recorder = new FakeRecorder(clock);
  const engine = new FakeSpeechEngine();
  const logger = createLogger({ sink: createLogSink(options.logsDir), homeDir: homedir() });
  const views: OverlayView[] = [];
  const engineStates: DictationState[] = [];
  let app: FluisterApp | null = null;

  // Record the machine state at each engine call, to prove live segments run while still recording.
  const transcribe = engine.transcribe.bind(engine);
  engine.transcribe = (audio, opts, signal) => {
    engineStates.push(app?.machine.state() ?? 'idle');
    return transcribe(audio, opts, signal);
  };

  app = await createApp({
    platform,
    engine,
    vad: new FakeVad(),
    recorder,
    clock,
    logger,
    settings: new FakeSettingsStore(),
    history: new FakeHistoryStore(),
    overlay: { show: (view) => views.push(view) },
    findModel: async (id): Promise<InstalledModel> => ({ id, engine: 'whisper', files: [], builtIn: true }),
    measuredRtf: () => null,
    newId: () => randomUUID(),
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
  };
  Object.defineProperty(globalThis, TEST_HOOK_KEY, { value: hook, enumerable: false });
  return running;
}

/** Lets queued promise continuations and I/O callbacks run (two macrotask turns). */
async function settle(): Promise<void> {
  for (let i = 0; i < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}
