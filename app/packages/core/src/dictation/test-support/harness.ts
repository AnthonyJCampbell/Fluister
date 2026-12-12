// Test harness for the dictation state machine: the S3 fakes, an injected FakeClock and a record of every effect.
// Lives under test-support/ so it may import the platform fake (SPEC §3.2: tests are exempt from import rules).
import { createFakePlatform, type FakePlatform } from '@fluister/platform/fake/index';
import { FakeClock, FakeLogger, FakeRecorder, FakeTranscriber, toneFrame } from '../../contracts/fakes/index';
import type { HistoryEntry } from '../../contracts/history';
import type { MessageCode } from '../../contracts/errors';
import type { Settings } from '../../contracts/settings';
import type { Result } from '../../contracts/types';
import { defaultSettings } from '../../settings/defaults';
import { createDictationMachine } from '../machine';
import type { DictationEffect, DictationMachine } from '../types';

export interface Harness {
  m: DictationMachine;
  clock: FakeClock;
  platform: FakePlatform;
  recorder: FakeRecorder;
  transcriber: FakeTranscriber;
  logger: FakeLogger;
  effects: DictationEffect[];
  history: HistoryEntry[];
  settings: Settings;
  hasModel: boolean;
  /** What the next history.add returns. */
  historyResult: Result<void, 'disk_full' | 'io'>;
  /** While set, paste.deliver waits until releaseDeliver(). */
  holdDeliver(): void;
  releaseDeliver(): void;
  /** Message codes emitted so far, in order. */
  messages(): MessageCode[];
  states(): string[];
  /** Effects emitted since the last call. */
  take(): DictationEffect[];
  esc(): boolean;
}

export function frame(ms = 100, amplitude = 10_000): Int16Array {
  return toneFrame(ms, amplitude);
}

/** Lets every pending promise continuation run. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

export interface SetupOptions {
  /** Use this transcriber instead of a plain FakeTranscriber. */
  transcriber?: FakeTranscriber;
  /** Called with every effect, synchronously, after it is recorded. */
  onEmit?: (e: DictationEffect) => void;
}

export function setup(change: (s: Settings) => void = () => undefined, options: SetupOptions = {}): Harness {
  const clock = new FakeClock(1_000_000);
  const platform = createFakePlatform();
  const recorder = new FakeRecorder();
  const transcriber = options.transcriber ?? new FakeTranscriber();
  const logger = new FakeLogger();
  const settings = structuredClone(defaultSettings);
  change(settings);
  const effects: DictationEffect[] = [];
  let taken = 0;
  let n = 0;
  let gate: Promise<void> | null = null;
  let openGate: (() => void) | null = null;

  const realDeliver = platform.paste.deliver;
  platform.paste.deliver = async (text, options) => {
    if (gate !== null) await gate;
    return realDeliver(text, options);
  };

  const h: Harness = {
    m: undefined as unknown as DictationMachine,
    clock,
    platform,
    recorder,
    transcriber,
    logger,
    effects,
    history: [],
    settings,
    hasModel: true,
    historyResult: { ok: true, value: undefined },
    holdDeliver() {
      gate = new Promise((resolve) => {
        openGate = resolve;
      });
    },
    releaseDeliver() {
      openGate?.();
      gate = null;
    },
    messages: () => effects.flatMap((e) => (e.type === 'message' ? [e.code] : [])),
    states: () => effects.flatMap((e) => (e.type === 'state' ? [e.state] : [])),
    take() {
      const out = effects.slice(taken);
      taken = effects.length;
      return out;
    },
    esc: () => platform.control.press('cancel'),
  };
  h.m = createDictationMachine({
    platform,
    recorder,
    transcriber,
    clock,
    logger,
    history: {
      add: async (entry) => {
        h.history.push(entry);
        return h.historyResult;
      },
    },
    settings: () => h.settings,
    hasModel: () => h.hasModel,
    newId: () => `d${++n}`,
    emit: (e) => {
      effects.push(e);
      options.onEmit?.(e);
    },
  });
  return h;
}

/** Dictate down, the microphone opens and the first frame arrives. */
export async function recording(h: Harness, ms = 100): Promise<void> {
  h.m.dictateDown();
  await flush();
  h.recorder.feed(frame(ms));
}

/** A whole toggle dictation up to the end of delivery. */
export async function dictate(h: Harness, ms = 1000): Promise<void> {
  await recording(h, ms);
  h.clock.advance(ms);
  h.m.dictateDown();
  await flush();
}
