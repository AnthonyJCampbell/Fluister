// SPEC §4.10 settings schema (zod), the §4.2 shortcut rules, and applying a change. Used by the settings store (S5),
// the settings IPC domain (zod validation, §3.7) and the fakes.
import { z } from 'zod';
import type { KeyCombo, Modifier } from '../contracts/types';
import type { Settings, SettingsPatch } from '../contracts/settings';
import { defaultSettings } from './defaults';

/** The version of settings.json this build writes (§4.10: "a version field and a migration per version"). */
export const SETTINGS_VERSION = 1;

const MODIFIERS: readonly Modifier[] = ['ctrl', 'alt', 'shift', 'meta'];
/** KeyboardEvent.code values of modifier keys: never the non-modifier key of a combo. */
const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/;
/** Keys that are a valid shortcut on their own (§4.2). */
const SOLO_KEY = /^(F1[3-9]|F2[0-4]|Pause)$/;
/** A KeyboardEvent.code: letters and digits, starting with a capital. */
const KEY_CODE = /^[A-Z][A-Za-z0-9]*$/;

/**
 * §4.2 valid combos (for dictate, pasteLast, cycleLanguage): one or more modifiers plus exactly one non-modifier key,
 * or a single F13–F24 or Pause key. Modifier-only combos are not supported. Modifiers may not repeat.
 */
export function isValidCombo(combo: KeyCombo): boolean {
  if (!KEY_CODE.test(combo.key) || MODIFIER_CODES.test(combo.key)) return false;
  if (new Set(combo.mods).size !== combo.mods.length) return false;
  if (!combo.mods.every((m) => MODIFIERS.includes(m))) return false;
  return combo.mods.length > 0 || SOLO_KEY.test(combo.key);
}

export const modifierSchema = z.enum(['ctrl', 'alt', 'shift', 'meta']);
/** Shape only; isValidCombo decides whether a combo may be registered (§4.2). */
export const keyComboSchema: z.ZodType<KeyCombo> = z.strictObject({
  mods: z.array(modifierSchema).max(4),
  key: z.string().min(1).max(32),
});
const validComboSchema = keyComboSchema.refine(isValidCombo, { message: 'invalid combo' });

const shortcut = z.strictObject({
  combo: validComboSchema,
  mode: z.enum(['toggle', 'hold']),
  tapThresholdMs: z.number().int().min(150).max(1000),
  pasteLast: validComboSchema.nullable(),
  cycleLanguage: validComboSchema.nullable(),
});
const audio = z.strictObject({
  deviceId: z.string().max(512).nullable(),
  deviceLabel: z.string().max(512).nullable(),
  vad: z.boolean(),
});
const speech = z.strictObject({
  language: z.enum(['en', 'nl', 'auto']),
  autoFallback: z.enum(['en', 'nl']),
  model: z.string().min(1).max(128),
  quality: z.enum(['fast', 'accurate']),
  liveSegments: z.boolean(),
});
/** One line of text, so a word list entry can never put a line break into a paste. */
const wordText = z
  .string()
  .max(64)
  .regex(/^\P{Cc}*$/u);
const textFields = {
  format: z.boolean(),
  spokenCommands: z.boolean(),
  trailingSpace: z.boolean(),
  spokenPunctuation: z.boolean(),
  tidy: z.boolean(),
  paragraphs: z.boolean(),
  numbers: z.boolean(),
  words: z.array(z.strictObject({ heard: wordText, write: wordText.refine((s) => s.trim() !== '') })).max(200),
};
// The last four came after settings version 1 (D39), like `paste.clipboardHistory` below.
const text = z.strictObject({
  ...textFields,
  tidy: textFields.tidy.default(defaultSettings.text.tidy),
  paragraphs: textFields.paragraphs.default(defaultSettings.text.paragraphs),
  numbers: textFields.numbers.default(defaultSettings.text.numbers),
  words: textFields.words.default(() => []),
});
const pasteFields = {
  method: z.enum(['clipboard', 'shiftInsert', 'type', 'copyOnly']),
  restoreDelayMs: z.number().int().min(100).max(2000),
  clipboardHistory: z.boolean(),
};
// `clipboardHistory` came after settings version 1 (S13, D25): a file without it reads as the default. The patch
// schema below uses the fields without that default, so a change to `paste.method` never resets it.
const paste = z.strictObject({
  ...pasteFields,
  clipboardHistory: pasteFields.clipboardHistory.default(defaultSettings.paste.clipboardHistory),
});
const history = z.strictObject({ limit: z.union([z.literal(0), z.literal(100), z.literal(500)]) });
const overlay = z.strictObject({ position: z.enum(['bottomCenter', 'nearPointer', 'off']) });

export const settingsSchema: z.ZodType<Settings> = z.strictObject({
  shortcut,
  audio,
  speech,
  text,
  paste,
  history,
  overlay,
  sounds: z.boolean(),
  launchAtLogin: z.boolean(),
  firstRunDone: z.boolean(),
  closeHintShown: z.boolean(),
});

/** A change from a renderer (§3.7: validated with zod). The result of applying it is validated again. */
export const settingsPatchSchema: z.ZodType<SettingsPatch> = z.strictObject({
  shortcut: shortcut.partial().optional(),
  audio: audio.partial().optional(),
  speech: speech.partial().optional(),
  text: z.strictObject(textFields).partial().optional(),
  paste: z.strictObject(pasteFields).partial().optional(),
  history: history.partial().optional(),
  overlay: overlay.partial().optional(),
  sounds: z.boolean().optional(),
  launchAtLogin: z.boolean().optional(),
  firstRunDone: z.boolean().optional(),
  closeHintShown: z.boolean().optional(),
});

/** Applies a change and validates the result; null if either is invalid. Never mutates `settings`. */
export function applySettingsPatch(settings: Settings, patch: unknown): Settings | null {
  const parsedPatch = settingsPatchSchema.safeParse(patch);
  if (!parsedPatch.success) return null;
  const next = structuredClone(settings) as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(parsedPatch.data)) {
    if (value === undefined) continue;
    const current = next[key];
    next[key] =
      typeof value === 'object' && value !== null && typeof current === 'object' && current !== null
        ? { ...current, ...value }
        : value;
  }
  const parsed = settingsSchema.safeParse(next);
  return parsed.success ? parsed.data : null;
}
