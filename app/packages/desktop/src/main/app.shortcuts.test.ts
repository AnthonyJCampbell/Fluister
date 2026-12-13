// S25: the paste-last and cycle-language shortcuts, on the fakes. Nothing here sends a real key or paste.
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

async function start(
  seed?: (s: FakeSettingsStore) => Promise<unknown>,
  arrange?: (p: ReturnType<typeof createFakePlatform>) => void,
) {
  const clock = new FakeClock(0);
  const platform = createFakePlatform();
  arrange?.(platform);
  const views: unknown[] = [];
  const settings = new FakeSettingsStore();
  await settings.load();
  await seed?.(settings);
  let ids = 0;
  const app = await createApp({
    platform,
    clock,
    recorder: new FakeRecorder(clock),
    engine: new FakeSpeechEngine(),
    logger: Object.assign(new FakeLogger(), { flush: async () => undefined }),
    vad: new FakeVad(),
    settings,
    history: new FakeHistoryStore(),
    overlay: { show: (v) => void views.push(v) },
    findModel: async (id) => ({ id, engine: 'whisper', files: [], builtIn: true }),
    measuredRtf: () => null,
    newId: () => `d${++ids}`,
  });
  const advance = async (ms: number) => {
    for (let left = ms; left > 0; left -= 100) {
      clock.advance(Math.min(100, left));
      await settle();
    }
  };
  const dictate = async () => {
    platform.control.press('dictate');
    await settle();
    await advance(1000);
    platform.control.press('dictate');
    await settle();
    await advance(1500);
  };
  return { app, platform, settings, advance, dictate, views };
}

const PASTE = { mods: ['ctrl', 'alt'], key: 'KeyV' } as const;
const CYCLE = { mods: ['ctrl', 'alt'], key: 'KeyL' } as const;

const withShortcuts = (s: FakeSettingsStore) =>
  s.update({
    shortcut: { pasteLast: { ...PASTE, mods: [...PASTE.mods] }, cycleLanguage: { ...CYCLE, mods: [...CYCLE.mods] } },
  });

describe('paste last', () => {
  it('registers nothing while the shortcut is null', async () => {
    const t = await start();
    expect([...t.platform.control.registered().keys()]).toEqual(['dictate']);
    await t.app.quit();
  });

  it('delivers the last dictation through the paste port with the configured method', async () => {
    const t = await start(withShortcuts);
    expect(t.platform.control.registered().has('pasteLast')).toBe(true);
    await t.dictate();
    const last = t.app.machine.lastDictation();
    expect(last).not.toBeNull();
    const before = t.platform.control.pasted.length;
    t.platform.control.press('pasteLast');
    await settle();
    const pasted = t.platform.control.pasted;
    expect(pasted).toHaveLength(before + 1);
    expect(pasted.at(-1)).toEqual({ text: last, method: 'clipboard' });
    await t.app.quit();
  });

  it('does nothing when no dictation was kept', async () => {
    const t = await start(withShortcuts);
    t.platform.control.press('pasteLast');
    await settle();
    expect(t.platform.control.pasted).toHaveLength(0);
    expect(t.platform.control.clipboardWrites).toHaveLength(0);
    await t.app.quit();
  });

  it('is ignored while a dictation is under way', async () => {
    const t = await start(withShortcuts);
    await t.dictate();
    const before = t.platform.control.pasted.length;
    t.platform.control.press('dictate');
    await settle();
    t.platform.control.press('pasteLast');
    await settle();
    expect(t.platform.control.pasted).toHaveLength(before);
    await t.app.quit();
  });
});

describe('cycle language', () => {
  it('goes English, Nederlands, Auto, English', async () => {
    const t = await start(withShortcuts);
    const seen: string[] = [t.app.language()];
    for (let i = 0; i < 3; i++) {
      t.platform.control.press('cycleLanguage');
      await settle();
      seen.push(t.app.language());
    }
    expect(seen).toEqual(['en', 'nl', 'auto', 'en']);
    expect(t.settings.get().speech.language).toBe('en');
    await t.app.quit();
  });
});

describe('changing the shortcuts', () => {
  it('registerOptionalShortcuts follows the saved combos and clears removed ones', async () => {
    const t = await start();
    await t.settings.update({ shortcut: { pasteLast: { mods: ['ctrl', 'alt'], key: 'KeyV' } } });
    t.app.registerOptionalShortcuts();
    expect(t.platform.control.registered().has('pasteLast')).toBe(true);
    await t.settings.update({ shortcut: { pasteLast: null } });
    t.app.registerOptionalShortcuts();
    expect(t.platform.control.registered().has('pasteLast')).toBe(false);
    await t.app.quit();
  });

  it('applyOptionalShortcut registers a combo and keeps the old one when the new one is taken', async () => {
    const t = await start(withShortcuts);
    t.platform.control.takenCombos.push({ mods: ['ctrl', 'alt'], key: 'KeyP' });
    const r = t.app.applyOptionalShortcut('pasteLast', { mods: ['ctrl', 'alt'], key: 'KeyP' });
    expect(r).toEqual({ ok: false, error: 'in_use' });
    expect(t.platform.control.registered().get('pasteLast')).toEqual(PASTE);
    expect(t.app.applyOptionalShortcut('pasteLast', null)).toEqual({ ok: true, value: undefined });
    expect(t.platform.control.registered().has('pasteLast')).toBe(false);
    await t.app.quit();
  });

  it('applyOptionalShortcut rejects the dictate combo and the other optional combo, also while capturing', async () => {
    const t = await start(withShortcuts);
    t.platform.hotkeys.unregisterAll();
    expect(t.app.applyOptionalShortcut('pasteLast', t.settings.get().shortcut.combo)).toEqual({
      ok: false,
      error: 'in_use',
    });
    expect(t.app.applyOptionalShortcut('pasteLast', { mods: ['alt', 'ctrl'], key: 'KeyL' })).toEqual({
      ok: false,
      error: 'in_use',
    });
    await t.app.quit();
  });

  it('shows hotkey_in_use when a saved optional combo is taken at start-up (SPEC 4.2)', async () => {
    const t = await start(withShortcuts, (p) => p.control.takenCombos.push({ mods: ['ctrl', 'alt'], key: 'KeyV' }));
    expect(t.views).toContainEqual({ kind: 'message', code: 'hotkey_in_use', params: { shortcut: 'ctrl+alt+KeyV' } });
    await t.app.quit();
  });
});
