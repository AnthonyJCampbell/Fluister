// SPEC §4.2: the keys a shortcut may use on Windows, as one table: KeyboardEvent.code (what the Settings and Welcome
// windows capture) ↔ Electron accelerator (what globalShortcut takes) ↔ Win32 virtual key (GetAsyncKeyState,
// RegisterHotKey). A code that is not in this table cannot be registered on Windows.
import type { KeyCombo, Modifier } from '@fluister/core/contracts/index';

export interface KeyEntry {
  code: string;
  /** Electron accelerator key name; null when Electron cannot name the key (Pause: "conversion failure"). */
  accelerator: string | null;
  vk: number;
}

const entries: KeyEntry[] = [];
const add = (code: string, accelerator: string | null, vk: number): void => {
  entries.push({ code, accelerator, vk });
};

for (let i = 0; i < 26; i++) {
  const letter = String.fromCharCode(0x41 + i);
  add(`Key${letter}`, letter, 0x41 + i);
}
for (let i = 0; i <= 9; i++) add(`Digit${i}`, String(i), 0x30 + i);
for (let i = 1; i <= 24; i++) add(`F${i}`, `F${i}`, 0x6f + i);
for (let i = 0; i <= 9; i++) add(`Numpad${i}`, `num${i}`, 0x60 + i);
add('NumpadMultiply', 'nummult', 0x6a);
add('NumpadAdd', 'numadd', 0x6b);
add('NumpadSubtract', 'numsub', 0x6d);
add('NumpadDecimal', 'numdec', 0x6e);
add('NumpadDivide', 'numdiv', 0x6f);
add('Space', 'Space', 0x20);
add('Enter', 'Enter', 0x0d);
add('Tab', 'Tab', 0x09);
add('Backspace', 'Backspace', 0x08);
add('Delete', 'Delete', 0x2e);
add('Insert', 'Insert', 0x2d);
add('Home', 'Home', 0x24);
add('End', 'End', 0x23);
add('PageUp', 'PageUp', 0x21);
add('PageDown', 'PageDown', 0x22);
add('ArrowUp', 'Up', 0x26);
add('ArrowDown', 'Down', 0x28);
add('ArrowLeft', 'Left', 0x25);
add('ArrowRight', 'Right', 0x27);
add('Escape', 'Escape', 0x1b);
add('PrintScreen', 'PrintScreen', 0x2c);
add('Pause', null, 0x13);
add('Minus', '-', 0xbd);
add('Equal', '=', 0xbb);
add('BracketLeft', '[', 0xdb);
add('BracketRight', ']', 0xdd);
add('Backslash', '\\', 0xdc);
add('Semicolon', ';', 0xba);
add('Quote', "'", 0xde);
add('Comma', ',', 0xbc);
add('Period', '.', 0xbe);
add('Slash', '/', 0xbf);
add('Backquote', '`', 0xc0);
// Not offered: lock keys (CapsLock, NumLock, ScrollLock change state as a side effect), NumpadEnter (same virtual key
// as Enter), IntlBackslash and media keys (no stable accelerator).

export const KEYS: readonly KeyEntry[] = entries;

const byCode = new Map(entries.map((e) => [e.code, e]));
const byAccelerator = new Map(
  entries.filter((e) => e.accelerator !== null).map((e) => [e.accelerator!.toLowerCase(), e]),
);
const byVk = new Map(entries.map((e) => [e.vk, e]));

/** Modifiers in the order Electron accelerators conventionally list them. */
export const MODIFIER_ORDER: readonly Modifier[] = ['ctrl', 'alt', 'shift', 'meta'];
const MOD_ACCELERATOR: Record<Modifier, string> = { ctrl: 'Control', alt: 'Alt', shift: 'Shift', meta: 'Super' };
const ACCELERATOR_MOD: Record<string, Modifier> = {
  control: 'ctrl',
  ctrl: 'ctrl',
  commandorcontrol: 'ctrl',
  cmdorctrl: 'ctrl',
  alt: 'alt',
  option: 'alt',
  shift: 'shift',
  super: 'meta',
  meta: 'meta',
};
/** Generic (left-or-right) virtual keys of the modifiers. */
export const MOD_VK: Record<Modifier, number> = { ctrl: 0x11, alt: 0x12, shift: 0x10, meta: 0x5b };
/** RegisterHotKey fsModifiers bits. */
export const MOD_FLAG: Record<Modifier, number> = { alt: 0x1, ctrl: 0x2, shift: 0x4, meta: 0x8 };

export const keyByCode = (code: string): KeyEntry | undefined => byCode.get(code);
export const codeToAccelerator = (code: string): string | null => byCode.get(code)?.accelerator ?? null;
export const codeToVirtualKey = (code: string): number | null => byCode.get(code)?.vk ?? null;
export const virtualKeyToCode = (vk: number): string | null => byVk.get(vk)?.code ?? null;
export const acceleratorToCode = (accelerator: string): string | null =>
  byAccelerator.get(accelerator.toLowerCase())?.code ?? null;

const sortMods = (mods: readonly Modifier[]): Modifier[] =>
  MODIFIER_ORDER.filter((m) => mods.includes(m));

/** `Control+Shift+Space`; null when the key has no accelerator (see `KeyEntry.accelerator`) or is unknown. */
export function comboToAccelerator(combo: KeyCombo): string | null {
  const key = codeToAccelerator(combo.key);
  if (key === null) return null;
  return [...sortMods(combo.mods).map((m) => MOD_ACCELERATOR[m]), key].join('+');
}

/** Parses an accelerator this module produced (or an equivalent spelling); null if it is not one. */
export function acceleratorToCombo(accelerator: string): KeyCombo | null {
  const parts = accelerator.split('+');
  // A trailing "+" key would split into empty parts; this table names it "Plus"/"=" instead, so treat it as invalid.
  if (parts.some((p) => p === '')) return null;
  const keyPart = parts.pop()!;
  const mods: Modifier[] = [];
  for (const p of parts) {
    const m = ACCELERATOR_MOD[p.toLowerCase()];
    if (m === undefined || mods.includes(m)) return null;
    mods.push(m);
  }
  const code = acceleratorToCode(keyPart);
  return code === null ? null : { mods: sortMods(mods), key: code };
}

/** Virtual keys of every key in the combo: modifiers first, then the key. Null for an unknown key. */
export function comboToVirtualKeys(combo: KeyCombo): number[] | null {
  const vk = codeToVirtualKey(combo.key);
  if (vk === null) return null;
  return [...sortMods(combo.mods).map((m) => MOD_VK[m]), vk];
}

/** RegisterHotKey fsModifiers for the combo (without MOD_NOREPEAT). */
export const comboModifierFlags = (combo: KeyCombo): number =>
  combo.mods.reduce((flags, m) => flags | MOD_FLAG[m], 0);

/** A stable identity for a combo, independent of modifier order. */
export const comboId = (combo: KeyCombo): string => [...sortMods(combo.mods), combo.key].join('+');
