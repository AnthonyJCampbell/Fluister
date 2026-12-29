// S32 (D34), SPEC §4.1 "Staying awake": with a fake powerSaveBlocker, a blocker is held exactly while the machine is
// not idle: `prevent-display-sleep` while recording, `prevent-app-suspension` while transcribing and delivering.
import {
  FakeClock,
  FakeHistoryStore,
  FakeLogger,
  FakeRecorder,
  FakeSettingsStore,
} from '@fluister/core/contracts/fakes/index';
import type { DictationState } from '@fluister/core/dictation/index';
import { FakeSpeechEngine, FakeVad } from '@fluister/engines/fake/index';
import { createFakePlatform } from '@fluister/platform/fake/index';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { createKeepAwake, keepAwakeMode, type KeepAwakeMode, type PowerSaveBlockerLike } from './keep-awake';

class FakeBlocker implements PowerSaveBlockerLike {
  private next = 1;
  readonly started = new Map<number, KeepAwakeMode>();
  readonly log: string[] = [];
  failStart = false;
  failStop = false;

  start(type: KeepAwakeMode): number {
    if (this.failStart) throw new Error('start failed');
    const id = this.next++;
    this.started.set(id, type);
    this.log.push(`start ${type}`);
    return id;
  }

  stop(id: number): void {
    if (this.failStop) throw new Error('stop failed');
    this.log.push(`stop ${this.started.get(id) ?? '?'}`);
    this.started.delete(id);
  }

  /** The modes held now. */
  held(): KeepAwakeMode[] {
    return [...this.started.values()];
  }
}

describe('keepAwakeMode', () => {
  it.each([
    ['idle', null],
    ['recording', 'prevent-display-sleep'],
    ['transcribing', 'prevent-app-suspension'],
    ['delivering', 'prevent-app-suspension'],
  ] as const)('%s → %s', (state, mode) => {
    expect(keepAwakeMode(state)).toBe(mode);
  });
});

describe('createKeepAwake', () => {
  it('holds one blocker in the asked mode, swaps without a gap, and releases it', () => {
    const b = new FakeBlocker();
    const k = createKeepAwake(b, new FakeLogger());
    k.hold('prevent-display-sleep');
    k.hold('prevent-display-sleep'); // the same mode: nothing new
    expect(b.held()).toEqual(['prevent-display-sleep']);
    k.hold('prevent-app-suspension');
    expect(b.held()).toEqual(['prevent-app-suspension']);
    k.hold(null);
    k.hold(null);
    expect(b.held()).toEqual([]);
    expect(b.log).toEqual([
      'start prevent-display-sleep',
      'start prevent-app-suspension', // the new one before the old one stops
      'stop prevent-display-sleep',
      'stop prevent-app-suspension',
    ]);
  });

  it('never throws: a failing start or stop is logged as internal', () => {
    const b = new FakeBlocker();
    const logger = new FakeLogger();
    const k = createKeepAwake(b, logger);
    b.failStart = true;
    expect(() => k.hold('prevent-display-sleep')).not.toThrow();
    expect(b.held()).toEqual([]);
    b.failStart = false;
    k.hold('prevent-display-sleep');
    b.failStop = true;
    expect(() => k.hold(null)).not.toThrow();
    expect(logger.errors()).toEqual(['internal', 'internal']);
    // Released as far as Fluister knows: a later hold starts a new one.
    b.failStop = false;
    k.hold('prevent-app-suspension');
    expect(b.log.at(-1)).toBe('start prevent-app-suspension');
  });
});

describe('createApp holds the blocker exactly while the machine is not idle (§4.1)', () => {
  async function start(arrange?: (f: { engine: FakeSpeechEngine; recorder: FakeRecorder }) => void) {
    const clock = new FakeClock(0);
    const platform = createFakePlatform();
    const recorder = new FakeRecorder(clock);
    const engine = new FakeSpeechEngine();
    arrange?.({ engine, recorder });
    const blocker = new FakeBlocker();
    const logger = Object.assign(new FakeLogger(), { flush: async () => undefined });
    /** After each state change: the state and the modes held then. */
    const seen: [DictationState, KeepAwakeMode[]][] = [];
    let ids = 0;
    const keepAwake = createKeepAwake(blocker, logger);
    const app = await createApp({
      clock,
      platform,
      recorder,
      engine,
      logger,
      vad: new FakeVad(),
      settings: new FakeSettingsStore(),
      history: new FakeHistoryStore(),
      overlay: { show: () => undefined },
      findModel: async (id) => ({ id, engine: 'whisper', files: [], builtIn: true }),
      measuredRtf: () => null,
      newId: () => `d${++ids}`,
      keepAwake: {
        hold(mode) {
          keepAwake.hold(mode);
          seen.push([app.machine.state(), blocker.held()]);
        },
      },
    });
    const settle = async () => {
      for (let i = 0; i < 2; i++) await new Promise<void>((r) => setImmediate(r));
    };
    const advance = async (ms: number) => {
      for (let left = ms; left > 0; left -= 100) {
        clock.advance(Math.min(100, left));
        await settle();
      }
    };
    const press = async () => {
      platform.control.press('dictate');
      await settle();
    };
    return { app, blocker, seen, advance, press, platform, engine };
  }

  const expected = (state: DictationState): KeepAwakeMode[] => {
    const mode = keepAwakeMode(state);
    return mode === null ? [] : [mode];
  };

  it('a whole dictation: display-sleep while recording, app-suspension while writing and pasting, none in idle', async () => {
    const t = await start();
    expect(t.blocker.held()).toEqual([]);
    await t.press();
    await t.advance(1000);
    await t.press();
    await t.advance(1000);
    expect(t.app.machine.state()).toBe('idle');
    expect(t.seen.map(([state]) => state)).toEqual(['recording', 'transcribing', 'delivering', 'idle']);
    for (const [state, held] of t.seen) expect(held).toEqual(expected(state));
    expect(t.blocker.held()).toEqual([]);
    await t.app.quit();
  });

  it('Esc while recording and quit while writing both release it', async () => {
    const t = await start((f) => (f.engine.hang = true));
    await t.press();
    await t.advance(500);
    expect(t.blocker.held()).toEqual(['prevent-display-sleep']);
    t.platform.control.press('cancel');
    expect(t.blocker.held()).toEqual([]);

    await t.press();
    await t.advance(500);
    await t.press();
    expect(t.blocker.held()).toEqual(['prevent-app-suspension']);
    await t.app.quit();
    expect(t.blocker.held()).toEqual([]);
    for (const [state, held] of t.seen) expect(held).toEqual(expected(state));
  });

  it('a lock while recording keeps the machine awake until the copy is done', async () => {
    const t = await start();
    await t.press();
    await t.advance(1000);
    t.app.power('lock-screen');
    expect(t.blocker.held()).toEqual(['prevent-app-suspension']);
    await t.advance(1000);
    expect(t.app.machine.state()).toBe('idle');
    expect(t.blocker.held()).toEqual([]);
    await t.app.quit();
  });
});
