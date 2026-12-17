// S16a: createApp on the fakes, for what the e2e suite cannot set up: hanging engines, failed loads, taken
// shortcuts. Time moves only through advance().
// S16: the overlay is now S17's overlay model (what the real window shows), so a message shown during a dictation
// appears as a `notice` on the recording or writing view; names() reports the notice's code in that case.
import {
  FakeClock,
  FakeHistoryStore,
  FakeLogger,
  FakeRecorder,
  FakeSettingsStore,
} from '@fluister/core/contracts/fakes/index';
import { FakeSpeechEngine, FakeVad } from '@fluister/engines/fake/index';
import { createFakePlatform } from '@fluister/platform/fake/index';
import { describe, expect, it } from 'vitest';
import type { OverlayView } from '../shared/ipc/overlay';
import { createOverlayModel } from '../overlay/model';
import { createApp } from './app';

interface Options {
  rtf?: number;
  /** Changes the fakes before createApp runs. */
  arrange?(fakes: Fakes): void;
}

function createFakes() {
  const clock = new FakeClock(0);
  return {
    clock,
    platform: createFakePlatform(),
    recorder: new FakeRecorder(clock),
    engine: new FakeSpeechEngine(),
    logger: Object.assign(new FakeLogger(), { flush: async () => undefined }),
  };
}
type Fakes = ReturnType<typeof createFakes>;

/** S17's overlay model behind the app's overlay port, recording every view it would show. */
function overlayRecorder(clock: FakeClock, views: OverlayView[]) {
  const model = createOverlayModel(clock, (view) => views.push(view));
  return { begin: () => model.begin(), show: model.show, idle: () => model.idle(), level: () => undefined };
}

/** A message's code, a notice's code, or the view kind. */
function viewName(v: OverlayView): string {
  if (v.kind === 'message') return v.code;
  if ((v.kind === 'recording' || v.kind === 'writing') && v.notice !== undefined) return v.notice.code;
  return v.kind;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}

async function start(options: Options = {}) {
  const fakes = createFakes();
  options.arrange?.(fakes);
  const views: OverlayView[] = [];
  let ids = 0;
  const app = await createApp({
    ...fakes,
    vad: new FakeVad(),
    settings: new FakeSettingsStore(),
    history: new FakeHistoryStore(),
    overlay: overlayRecorder(fakes.clock, views),
    findModel: async (id) => ({ id, engine: 'whisper', files: [], builtIn: true }),
    measuredRtf: () => options.rtf ?? null,
    newId: () => `d${++ids}`,
  });
  return {
    ...fakes,
    app,
    views,
    /** The views as message codes or view kinds. */
    names: () => views.map(viewName),
    async press() {
      fakes.platform.control.press('dictate');
      await settle();
    },
    async advance(ms: number) {
      for (let left = ms; left > 0; left -= 100) {
        fakes.clock.advance(Math.min(100, left));
        await settle();
      }
    },
  };
}

describe('a model that is installed but does not load', () => {
  it('shows engine_failed at start-up and after the next dictation, never model_missing', async () => {
    const t = await start({ arrange: (f) => (f.engine.loadError = 'model_invalid') });
    expect(t.names()).toEqual(['engine_failed']);
    expect(t.logger.events('engine_selftest').map((e) => e.fields['ok'])).toEqual([false]);
    expect(t.logger.errors()).toContain('model_invalid');

    await t.press();
    await t.advance(1000);
    await t.press();
    await t.advance(500);
    expect(t.names().at(-1)).toBe('engine_failed');
    expect(t.names()).not.toContain('model_missing');
    await t.app.quit();
  });
});

describe('a dictate shortcut another app holds', () => {
  it('keeps the app running and shows hotkey_in_use with the shortcut', async () => {
    const t = await start({
      arrange: (f) => f.platform.control.takenCombos.push({ mods: ['ctrl', 'shift'], key: 'Space' }),
    });
    expect(t.views).toEqual([{ kind: 'message', code: 'hotkey_in_use', params: { shortcut: 'ctrl+shift+Space' } }]);
    expect(t.logger.events('hotkey_failed')).toHaveLength(1);
    await t.app.quit();
  });
});

describe('overlay: a base view under a timed message', () => {
  it('shows Writing again when busy expires and the engine is still working', async () => {
    const t = await start({ arrange: (f) => (f.engine.hang = true) });
    await t.press();
    await t.advance(1000);
    await t.press();
    await t.press();
    expect(t.names().at(-1)).toBe('busy');
    await t.advance(2500);
    expect(t.app.machine.state()).toBe('transcribing');
    expect(t.names().at(-1)).toBe('writing');
    await t.app.quit();
  });

  it('keeps mic_fallback for its display time before the recording view takes over', async () => {
    const t = await start({
      arrange: (f) => (f.recorder.startResult = { ok: true, value: { usedFallback: true, fallbackLabel: 'Desk' } }),
    });
    await t.press();
    await t.advance(1000);
    expect(t.names().at(-1)).toBe('mic_fallback');
    await t.advance(5500);
    expect(t.names().at(-1)).toBe('recording');
    await t.app.quit();
  });

  it('shows Writing at key release even while mic_fallback is up', async () => {
    const t = await start({
      arrange: (f) => {
        f.engine.hang = true;
        f.recorder.startResult = { ok: true, value: { usedFallback: true, fallbackLabel: 'Desk' } };
      },
    });
    await t.press();
    await t.advance(1000);
    await t.press();
    expect(t.names().at(-1)).toBe('writing');
    await t.app.quit();
  });

  it('replaces the previous dictation’s Done with the recording view of the next one', async () => {
    const t = await start();
    await t.press();
    await t.advance(1000);
    await t.press();
    await t.advance(500);
    expect(t.names().at(-1)).toBe('done');
    await t.press();
    await t.advance(200);
    expect(t.names().at(-1)).toBe('recording');
    await t.app.quit();
  });

  it('a lock while recording stops it and copies the text (D34): copied, nothing pasted', async () => {
    const t = await start();
    await t.press();
    await t.advance(1000);
    t.app.power('lock-screen');
    expect(t.app.machine.state()).toBe('transcribing');
    await t.advance(2000);
    expect(t.app.machine.state()).toBe('idle');
    expect(t.platform.control.pasted).toEqual([]);
    expect(t.names().at(-1)).toBe('copied');
    await t.app.quit();
  });

  it('3 minutes with nothing heard: silence_stop on the writing view, then the text is delivered (D34)', async () => {
    const t = await start();
    await t.press();
    await t.advance(1000);
    // No more frames, and one jump: minutes of audio would make the test take seconds.
    t.recorder.micFrames = false;
    t.clock.advance(3 * 60_000 - 10_000);
    await settle();
    expect(t.app.machine.state()).toBe('recording');
    t.clock.advance(15_000);
    expect(t.app.machine.state()).not.toBe('recording');
    expect(t.views.at(-1)).toMatchObject({ kind: 'writing', notice: { code: 'silence_stop' } });
    await t.advance(2000);
    expect(t.app.machine.state()).toBe('idle');
    expect(t.platform.control.pasted).toHaveLength(1);
    await t.app.quit();
  });

  it('keeps long_forecast visible after finish starts, then shows Writing', async () => {
    const t = await start({ rtf: 1000, arrange: (f) => (f.engine.hang = true) });
    await t.press();
    await t.advance(1000);
    await t.press();
    await t.advance(100);
    // S17 shows long_forecast as a notice on the writing view.
    const last = t.views.at(-1);
    expect(last?.kind === 'writing' ? last.notice : last).toEqual({ code: 'long_forecast', params: { minutes: '17' } });
    await t.advance(6000);
    expect(t.names().at(-1)).toBe('writing');
    await t.app.quit();
  });
});
