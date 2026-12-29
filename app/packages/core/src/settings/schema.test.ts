// SPEC §4.10 schema, §4.2 combo rules, and defaults.
import { describe, expect, it } from 'vitest';
import type { KeyCombo } from '../contracts/types';
import { CANCEL_COMBO, defaultSettings, DICTATION_TIMING, PIPELINE } from './defaults';
import { applySettingsPatch, isValidCombo, keyComboSchema, settingsPatchSchema, settingsSchema } from './schema';

describe('isValidCombo (SPEC §4.2)', () => {
  const valid: KeyCombo[] = [
    { mods: ['ctrl', 'shift'], key: 'Space' },
    { mods: ['alt'], key: 'KeyD' },
    { mods: ['ctrl', 'alt', 'shift', 'meta'], key: 'Digit1' },
    { mods: [], key: 'F13' },
    { mods: [], key: 'F19' },
    { mods: [], key: 'F24' },
    { mods: [], key: 'Pause' },
    { mods: ['ctrl'], key: 'F5' },
  ];
  const invalid: [string, KeyCombo][] = [
    ['modifier only', { mods: ['ctrl', 'shift'], key: 'ShiftLeft' }],
    ['modifier only (right)', { mods: ['alt'], key: 'ControlRight' }],
    ['modifier only (meta)', { mods: ['ctrl'], key: 'MetaLeft' }],
    ['no modifier, ordinary key', { mods: [], key: 'KeyD' }],
    ['no modifier, F12', { mods: [], key: 'F12' }],
    ['no modifier, F25', { mods: [], key: 'F25' }],
    ['plain Esc', CANCEL_COMBO],
    ['empty key', { mods: ['ctrl'], key: '' }],
    ['not a key code', { mods: ['ctrl'], key: 'd' }],
    ['repeated modifier', { mods: ['ctrl', 'ctrl'], key: 'KeyD' }],
    ['unknown modifier', { mods: ['hyper' as 'ctrl'], key: 'KeyD' }],
  ];

  it.each(valid)('accepts %j', (combo) => expect(isValidCombo(combo)).toBe(true));
  it.each(invalid)('rejects %s', (_name, combo) => expect(isValidCombo(combo)).toBe(false));
});

describe('settings schema (SPEC §4.10)', () => {
  it('accepts the defaults', () => {
    expect(settingsSchema.parse(defaultSettings)).toEqual(defaultSettings);
  });

  it('has the §4.10 defaults, with S3 placeholders for the TBD values', () => {
    expect(defaultSettings.shortcut).toEqual({
      combo: { mods: ['ctrl', 'shift'], key: 'Space' },
      mode: 'toggle',
      tapThresholdMs: 300,
      pasteLast: null,
      cycleLanguage: null,
    });
    expect(defaultSettings.speech).toEqual({
      language: 'en',
      autoFallback: 'en',
      model: 'parakeet-tdt-0.6b-v3-int8',
      quality: 'fast',
      liveSegments: true,
    });
    expect(defaultSettings.text).toEqual({
      format: true,
      spokenCommands: true,
      trailingSpace: true,
      spokenPunctuation: false,
      tidy: true,
      paragraphs: true,
      numbers: true,
      words: [],
    });
    expect(defaultSettings.audio).toEqual({ deviceId: null, deviceLabel: null, vad: true });
    expect(defaultSettings.paste).toEqual({ method: 'clipboard', restoreDelayMs: 500, clipboardHistory: true });
    expect(defaultSettings.history.limit).toBe(100);
    expect(defaultSettings.overlay.position).toBe('bottomCenter');
    expect([
      defaultSettings.sounds,
      defaultSettings.launchAtLogin,
      defaultSettings.firstRunDone,
      defaultSettings.closeHintShown,
    ]).toEqual([true, false, false, false]);
  });

  it('rejects unknown keys at every level', () => {
    expect(settingsSchema.safeParse({ ...defaultSettings, extra: 1 }).success).toBe(false);
    expect(
      settingsSchema.safeParse({ ...defaultSettings, speech: { ...defaultSettings.speech, extra: 1 } }).success,
    ).toBe(false);
    expect(keyComboSchema.safeParse({ mods: [], key: 'F13', extra: 1 }).success).toBe(false);
  });

  it.each([
    ['tapThresholdMs below 150', { shortcut: { ...defaultSettings.shortcut, tapThresholdMs: 149 } }],
    ['tapThresholdMs above 1000', { shortcut: { ...defaultSettings.shortcut, tapThresholdMs: 1001 } }],
    ['restoreDelayMs below 100', { paste: { ...defaultSettings.paste, restoreDelayMs: 99 } }],
    ['restoreDelayMs above 2000', { paste: { ...defaultSettings.paste, restoreDelayMs: 2001 } }],
    ['history limit 50', { history: { limit: 50 } }],
    ['language fr', { speech: { ...defaultSettings.speech, language: 'fr' } }],
    ['autoFallback auto', { speech: { ...defaultSettings.speech, autoFallback: 'auto' } }],
    ['empty model', { speech: { ...defaultSettings.speech, model: '' } }],
    ['invalid combo', { shortcut: { ...defaultSettings.shortcut, combo: { mods: [], key: 'KeyA' } } }],
    ['invalid pasteLast', { shortcut: { ...defaultSettings.shortcut, pasteLast: { mods: [], key: 'KeyA' } } }],
    ['overlay position top', { overlay: { position: 'top' } }],
    ['paste method ctrlV', { paste: { ...defaultSettings.paste, method: 'ctrlV' } }],
  ])('rejects %s', (_name, change) => {
    expect(settingsSchema.safeParse({ ...defaultSettings, ...change }).success).toBe(false);
  });

  it('reads a file from before D39: the new text settings get their defaults', () => {
    const { tidy, paragraphs, numbers, words, ...old } = defaultSettings.text;
    expect([tidy, paragraphs, numbers, words]).toEqual([true, true, true, []]);
    expect(settingsSchema.parse({ ...defaultSettings, text: old })).toEqual(defaultSettings);
  });

  it.each([
    ['a line break', { heard: 'a\nb', write: 'c' }],
    ['a word over 64 letters', { heard: 'a', write: 'b'.repeat(65) }],
    ['nothing to write', { heard: 'a', write: ' ' }],
    ['an unknown key', { heard: 'a', write: 'b', extra: 1 }],
  ])('rejects a word list entry with %s', (_name, entry) => {
    expect(
      settingsSchema.safeParse({ ...defaultSettings, text: { ...defaultSettings.text, words: [entry] } }).success,
    ).toBe(false);
  });

  it('a change to one text switch never resets the word list', () => {
    const words = [{ heard: 'flow ster', write: 'Fluister' }];
    const withWords = applySettingsPatch(defaultSettings, { text: { words } })!;
    expect(applySettingsPatch(withWords, { text: { tidy: false } })?.text).toEqual({
      ...defaultSettings.text,
      tidy: false,
      words,
    });
  });

  it('accepts the edges of every range', () => {
    for (const tapThresholdMs of [150, 1000]) {
      expect(
        settingsSchema.safeParse({ ...defaultSettings, shortcut: { ...defaultSettings.shortcut, tapThresholdMs } })
          .success,
      ).toBe(true);
    }
    for (const restoreDelayMs of [100, 2000]) {
      expect(
        settingsSchema.safeParse({ ...defaultSettings, paste: { ...defaultSettings.paste, restoreDelayMs } }).success,
      ).toBe(true);
    }
    for (const limit of [0, 100, 500]) {
      expect(settingsSchema.safeParse({ ...defaultSettings, history: { limit } }).success).toBe(true);
    }
  });
});

describe('applySettingsPatch', () => {
  it('changes one key and keeps the rest of its group', () => {
    const next = applySettingsPatch(defaultSettings, { speech: { language: 'auto' } });
    expect(next?.speech).toEqual({ ...defaultSettings.speech, language: 'auto' });
    expect(next?.text).toEqual(defaultSettings.text);
  });

  it('sets and clears a combo', () => {
    const combo = { mods: ['ctrl', 'alt'] as const, key: 'KeyL' };
    const set = applySettingsPatch(defaultSettings, {
      shortcut: { pasteLast: { mods: [...combo.mods], key: combo.key } },
    });
    expect(set?.shortcut.pasteLast).toEqual({ mods: ['ctrl', 'alt'], key: 'KeyL' });
    const cleared = applySettingsPatch(set!, { shortcut: { pasteLast: null } });
    expect(cleared?.shortcut.pasteLast).toBeNull();
  });

  it('changes top-level flags', () => {
    expect(applySettingsPatch(defaultSettings, { firstRunDone: true })?.firstRunDone).toBe(true);
  });

  it('returns null for an invalid patch or an invalid result, and never mutates its input', () => {
    const before = structuredClone(defaultSettings);
    expect(applySettingsPatch(defaultSettings, { nope: 1 })).toBeNull();
    expect(applySettingsPatch(defaultSettings, { shortcut: { tapThresholdMs: 5 } })).toBeNull();
    expect(applySettingsPatch(defaultSettings, 'not an object')).toBeNull();
    expect(applySettingsPatch(defaultSettings, { speech: { model: '' } })).toBeNull();
    expect(applySettingsPatch(defaultSettings, {})).toEqual(defaultSettings);
    expect(defaultSettings).toEqual(before);
  });

  it('ignores keys explicitly set to undefined', () => {
    expect(applySettingsPatch(defaultSettings, { sounds: undefined })).toEqual(defaultSettings);
  });

  it('patch schema rejects unknown keys inside a group', () => {
    expect(settingsPatchSchema.safeParse({ speech: { languages: 'en' } }).success).toBe(false);
  });
});

describe('fixed parameters', () => {
  it('match SPEC §4.1, §4.2 and §4.4.2', () => {
    expect(DICTATION_TIMING.bounceMs).toBe(250);
    expect(DICTATION_TIMING.firstFrameTimeoutMs).toBe(2000);
    // D34: no maximum length; silence stop after 3 minutes, checked every 5 s.
    expect(DICTATION_TIMING).not.toHaveProperty('maxRecordingMs');
    expect(DICTATION_TIMING).not.toHaveProperty('capWarningMs');
    expect(DICTATION_TIMING.silenceStopMs).toBe(180_000);
    expect(DICTATION_TIMING.silenceCheckMs).toBe(5000);
    expect(DICTATION_TIMING.keyUpPollMs).toBe(30);
    expect(PIPELINE.maxSegmentMs).toBe(28_000);
    expect(PIPELINE.vadPaddingMs).toBe(200);
    expect(PIPELINE.silencePeakDbfs).toBe(-50);
    expect(PIPELINE.minSpeechMs).toBe(250);
    expect(CANCEL_COMBO).toEqual({ mods: [], key: 'Escape' });
  });
});
