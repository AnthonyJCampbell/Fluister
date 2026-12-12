// Shortcut capture (SPEC §4.2, §5.4): turns the keys pressed in the Settings window into a KeyCombo.
// Pure, so the rules are unit-tested; the page only feeds it KeyboardEvent fields.
import type { KeyCombo, Modifier } from '@fluister/core/contracts/types';
import { isValidCombo } from '@fluister/core/settings/schema';

export interface KeyInput {
  /** KeyboardEvent.code */
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
}

export type CaptureStep =
  /** Only modifiers are down so far: show them, wait for the key. */
  | { kind: 'pending'; mods: Modifier[] }
  | { kind: 'cancel' }
  | { kind: 'combo'; combo: KeyCombo }
  /** A key was pressed that cannot make a valid shortcut (§4.2): `hotkey_invalid`. */
  | { kind: 'invalid'; combo: KeyCombo };

const MODIFIER_CODE = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/;

export function modsOf(e: Pick<KeyInput, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): Modifier[] {
  const mods: Modifier[] = [];
  if (e.ctrlKey) mods.push('ctrl');
  if (e.altKey) mods.push('alt');
  if (e.shiftKey) mods.push('shift');
  if (e.metaKey) mods.push('meta');
  return mods;
}

/** Esc on its own cancels; with a modifier it is an ordinary key (Ctrl+Shift+Esc belongs to Windows, not us). */
export function captureStep(e: KeyInput): CaptureStep {
  const mods = modsOf(e);
  if (e.code === 'Escape' && mods.length === 0) return { kind: 'cancel' };
  if (MODIFIER_CODE.test(e.code)) return { kind: 'pending', mods };
  const combo: KeyCombo = { mods, key: e.code };
  return isValidCombo(combo) ? { kind: 'combo', combo } : { kind: 'invalid', combo };
}

const MOD_NAMES: Record<Modifier, string> = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Win' };

const KEY_NAMES: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
};

/** A KeyboardEvent.code as the name on a keycap. */
export function keyName(code: string): string {
  const named = KEY_NAMES[code];
  if (named !== undefined) return named;
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1]!;
  const digit = /^Digit(\d)$/.exec(code);
  if (digit) return digit[1]!;
  const numpad = /^Numpad(\d)$/.exec(code);
  if (numpad) return `Num ${numpad[1]}`;
  return code;
}

/** The keycap labels of a combo, modifiers first: ["Ctrl", "Shift", "Space"]. */
export function comboKeys(combo: KeyCombo): string[] {
  const order: Modifier[] = ['ctrl', 'alt', 'shift', 'meta'];
  return [...order.filter((m) => combo.mods.includes(m)).map((m) => MOD_NAMES[m]), keyName(combo.key)];
}

export const modifierNames = (mods: readonly Modifier[]): string[] => mods.map((m) => MOD_NAMES[m]);
