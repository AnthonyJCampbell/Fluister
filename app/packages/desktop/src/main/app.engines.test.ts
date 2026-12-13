// S11: createApp registers the Whisper engine next to Parakeet (D27). A model is loaded and transcribed by the engine
// of its family; switching back frees the whisper model; quit disposes every engine. On fakes.
import type { InstalledModel } from '@fluister/core/contracts/engine';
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
import { createApp } from './app';

async function settle(): Promise<void> {
  for (let i = 0; i < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}

const MODELS: Record<string, InstalledModel> = {
  'parakeet-tdt-0.6b-v3-int8': { id: 'parakeet-tdt-0.6b-v3-int8', engine: 'parakeet', files: [], builtIn: true },
  'small-q5_1': { id: 'small-q5_1', engine: 'whisper', files: ['small-q5_1/ggml-small-q5_1.bin'], builtIn: false },
};

async function start(withWhisper = true, arrange?: (whisper: FakeSpeechEngine) => void) {
  const clock = new FakeClock(0);
  const platform = createFakePlatform();
  const parakeet = new FakeSpeechEngine();
  const whisper = new FakeSpeechEngine();
  parakeet.setTranscript('From Parakeet.');
  whisper.setTranscript('From whisper.');
  arrange?.(whisper);
  const shown: string[] = [];
  const settings = new FakeSettingsStore();
  let ids = 0;
  const app = await createApp({
    platform,
    engine: parakeet,
    ...(withWhisper ? { engines: { whisper } } : {}),
    vad: new FakeVad(),
    recorder: new FakeRecorder(clock),
    clock,
    logger: Object.assign(new FakeLogger(), { flush: async () => undefined }),
    settings,
    history: new FakeHistoryStore(),
    overlay: { show: (v) => void (v.kind === 'message' && shown.push(v.code)) },
    findModel: async (id) => MODELS[id] ?? null,
    measuredRtf: () => null,
    newId: () => `d${++ids}`,
  });
  const advance = async (ms: number) => {
    for (let left = ms; left > 0; left -= 100) {
      clock.advance(Math.min(100, left));
      await settle();
    }
  };
  return {
    app,
    platform,
    parakeet,
    whisper,
    shown,
    async dictate() {
      platform.control.setForeground({ handle: 'w1', elevated: false });
      platform.control.press('dictate');
      await settle();
      await advance(1000);
      platform.control.press('dictate');
      await settle();
      await advance(500);
    },
  };
}

describe('engines (S11)', () => {
  it('starts with Parakeet for the default model and leaves Whisper alone', async () => {
    const t = await start();
    expect(t.parakeet.model?.id).toBe('parakeet-tdt-0.6b-v3-int8');
    expect(t.whisper.model).toBeNull();
    await t.dictate();
    expect(t.platform.control.pasted.at(-1)?.text).toContain('From Parakeet');
    await t.app.quit();
  });

  it('a whisper model is loaded and transcribed by the Whisper engine', async () => {
    const t = await start();
    await t.app.setModel('small-q5_1');
    await settle();
    expect(t.whisper.model?.id).toBe('small-q5_1');
    expect(t.app.modelId()).toBe('small-q5_1');
    const before = t.parakeet.calls.length;
    await t.dictate();
    expect(t.whisper.calls.length).toBeGreaterThan(0);
    expect(t.parakeet.calls.length).toBe(before);
    expect(t.platform.control.pasted.at(-1)?.text).toContain('From whisper');
    await t.app.quit();
  });

  it('switching back to Parakeet frees the whisper model; quit disposes both engines', async () => {
    const t = await start();
    await t.app.setModel('small-q5_1');
    await t.app.setModel('parakeet-tdt-0.6b-v3-int8');
    await settle();
    expect(t.whisper.disposed).toBe(true);
    expect(t.parakeet.disposed).toBe(false);
    await t.dictate();
    expect(t.platform.control.pasted.at(-1)?.text).toContain('From Parakeet');
    await t.app.quit();
    expect(t.parakeet.disposed).toBe(true);
  });

  it('without a Whisper engine, a whisper model goes to the main engine as before', async () => {
    const t = await start(false);
    await t.app.setModel('small-q5_1');
    await settle();
    expect(t.parakeet.model?.id).toBe('small-q5_1');
    await t.app.quit();
  });

  it('a Whisper load refused with path_unsupported shows whisper_path_unsupported, not engine_failed (D33)', async () => {
    const t = await start(true, (w) => (w.loadError = 'path_unsupported'));
    expect(t.shown).toEqual([]);
    await t.app.setModel('small-q5_1');
    await settle();
    expect(t.shown).toEqual(['whisper_path_unsupported']);
    await t.app.quit();
  });

  it('any other load failure still shows engine_failed', async () => {
    const t = await start(true, (w) => (w.loadError = 'model_invalid'));
    await t.app.setModel('small-q5_1');
    await settle();
    expect(t.shown).toEqual(['engine_failed']);
    await t.app.quit();
  });
});
