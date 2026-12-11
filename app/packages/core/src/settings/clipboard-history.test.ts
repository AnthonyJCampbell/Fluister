// S13: the `paste.clipboardHistory` setting (SPEC §4.10, D25). Default on; a version-1 file without the key reads as
// on; a change to another paste field never resets it.
import { describe, expect, it } from 'vitest';
import { FakeClock, MemoryFileStore } from '../contracts/fakes/index';
import { bytes } from '../contracts/suites/index';
import { defaultSettings } from './defaults';
import fixtureV1 from './migrations/fixtures/v1.json';
import { applySettingsPatch, settingsPatchSchema, settingsSchema } from './schema';
import { FileSettingsStore, SETTINGS_FILE } from './store';

describe('paste.clipboardHistory', () => {
  it('defaults to true', () => {
    expect(defaultSettings.paste.clipboardHistory).toBe(true);
  });

  it('reads a version-1 file without the key as true and keeps the rest of the file', async () => {
    expect('clipboardHistory' in fixtureV1.paste).toBe(false);
    const files = new MemoryFileStore();
    await files.writeAtomic(SETTINGS_FILE, bytes(JSON.stringify(fixtureV1)));
    const store = new FileSettingsStore(files, new FakeClock(1));
    const info = await store.load();
    expect(info.corrupt).toBe(false);
    expect(store.get().paste).toEqual({ method: 'clipboard', restoreDelayMs: 700, clipboardHistory: true });
  });

  it('keeps false when it is stored as false', () => {
    const stored = { ...defaultSettings, paste: { ...defaultSettings.paste, clipboardHistory: false } };
    expect(settingsSchema.parse(stored).paste.clipboardHistory).toBe(false);
  });

  it.each([
    ['a string', 'no'],
    ['a number', 0],
    ['null', null],
  ])('rejects %s', (_label, value) => {
    const settings = { ...defaultSettings, paste: { ...defaultSettings.paste, clipboardHistory: value } };
    expect(settingsSchema.safeParse(settings).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ paste: { clipboardHistory: value } }).success).toBe(false);
  });

  it('can be switched off and on by a patch', () => {
    const off = applySettingsPatch(defaultSettings, { paste: { clipboardHistory: false } });
    expect(off?.paste).toEqual({ method: 'clipboard', restoreDelayMs: 500, clipboardHistory: false });
    expect(applySettingsPatch(off!, { paste: { clipboardHistory: true } })?.paste.clipboardHistory).toBe(true);
  });

  it('is not reset by a patch that changes another paste field', () => {
    const off = applySettingsPatch(defaultSettings, { paste: { clipboardHistory: false } })!;
    const next = applySettingsPatch(off, { paste: { method: 'shiftInsert' } });
    expect(next?.paste).toEqual({ method: 'shiftInsert', restoreDelayMs: 500, clipboardHistory: false });
    expect(settingsPatchSchema.parse({ paste: { method: 'shiftInsert' } })).toEqual({
      paste: { method: 'shiftInsert' },
    });
  });
});
