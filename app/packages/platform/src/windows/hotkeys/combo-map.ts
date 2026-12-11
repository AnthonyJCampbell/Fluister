// SPEC §4.2: the keys a shortcut may use on Windows. KeyboardEvent.code (what the Settings and Welcome windows capture)
// names a physical key; globalShortcut and RegisterHotKey take a virtual key, and which one a typing key has depends
// on the keyboard layout (AZERTY: the key in the KeyQ position is A). So typing keys carry their scan code, and their
// virtual key is looked up in the current layout; every other key has one virtual key on all layouts. The Electron
// accelerator then follows from the virtual key. A code that is not in this table cannot be registered on Windows.
import type { KeyCombo, Modifier } from '@fluister/core/contracts/index';

export interface KeyEntry {
  code: string;
  /** Electron accelerator key name for `vk`; null when Electron cannot name it (Pause: "conversion failure"). */
  accelerator: string | null;
  /** Virtual key on the US layout; for a key without `scan`, on every layout. */
  vk: number;
  /** Set 1 scan code of a key whose virtual key depends on the layout (letters, digit row, punctuation). */
  scan?: number;
}

/** The virtual key the current keyboard layout gives a scan code; 0 when it has none. */
export type LayoutLookup = (scan: number) => number;

const entries: KeyEntry[] = [];
const add = (code: string, accelerator: string | null, vk: number, scan?: number): void => {
  entries.push({ code, accelerator, vk, ...(scan === undefined ? {} : { scan }) });
};

/** Scan codes of KeyA … KeyZ. */
const LETTER_SCANS = [
  0x1e, 0x30, 0x2e, 0x20, 0x12, 0x21, 0x22, 0x23, 0x17, 0x24, 0x25, 0x26, 0x32, 0x31, 0x18, 0x19, 0x10, 0x13, 0x1f,
  0x14, 0x16, 0x2f, 0x11, 0x2d, 0x15, 0x2c,
];

for (let i = 0; i < 26; i++) {
  const letter = String.fromCharCode(0x41 + i);
  add(`Key${letter}`, letter, 0x41 + i, LETTER_SCANS[i]);
}
for (let i = 0; i <= 9; i++) add(`Digit${i}`, String(i), 0x30 + i, i === 0 ? 0x0b : 0x01 + i);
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
add('Minus', '-', 0xbd, 0x0c);
add('Equal', '=', 0xbb, 0x0d);
add('BracketLeft', '[', 0xdb, 0x1a);
add('BracketRight', ']', 0xdd, 0x1b);
add('Backslash', '\\', 0xdc, 0x2b);
add('Semicolon', ';', 0xba, 0x27);
add('Quote', "'", 0xde, 0x28);
add('Comma', ',', 0xbc, 0x33);
add('Period', '.', 0xbe, 0x34);
add('Slash', '/', 0xbf, 0x35);
add('Backquote', '`', 0xc0, 0x29);
// Not offered: lock keys (CapsLock, NumLock, ScrollLock change state as a side effect), NumpadEnter (same virtual key
// as Enter), IntlBackslash and media keys (no stable accelerator).

export const KEYS: readonly KeyEntry[] = entries;

const byCode = new Map(entries.map((e) => [e.code, e]));
const byAccelerator = new Map(
  entries.filter((e) => e.accelerator !== null).map((e) => [e.accelerator!.toLowerCase(), e]),
);
const byVk = new Map(entries.map((e) => [e.vk, e]));
const usByScan = new Map(entries.flatMap((e) => (e.scan === undefined ? [] : [[e.scan, e.vk] as const])));

/** The US layout, as a lookup. */
export const usLayout: LayoutLookup = (scan) => usByScan.get(scan) ?? 0;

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

const sortMods = (mods: readonly Modifier[]): Modifier[] => MODIFIER_ORDER.filter((m) => mods.includes(m));

/** The virtual key of a physical key on this layout; null for an unknown code or a key the layout leaves empty. */
export function layoutVirtualKey(code: string, layout: LayoutLookup): number | null {
  const e = byCode.get(code);
  if (e === undefined) return null;
  if (e.scan === undefined) return e.vk;
  const vk = layout(e.scan);
  return vk === 0 ? null : vk;
}

/** `Control+Shift+Space`; null when Electron has no name for the virtual key. */
export function acceleratorFor(mods: readonly Modifier[], vk: number): string | null {
  const key = byVk.get(vk)?.accelerator ?? null;
  if (key === null) return null;
  return [...sortMods(mods).map((m) => MOD_ACCELERATOR[m]), key].join('+');
}

/** `acceleratorFor` on the US layout; null when the key has no accelerator or is unknown. */
export function comboToAccelerator(combo: KeyCombo): string | null {
  const vk = codeToVirtualKey(combo.key);
  return vk === null ? null : acceleratorFor(combo.mods, vk);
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

/** US-layout virtual keys of every key in the combo: modifiers first, then the key. Null for an unknown key. */
export function comboToVirtualKeys(combo: KeyCombo): number[] | null {
  const vk = codeToVirtualKey(combo.key);
  if (vk === null) return null;
  return [...sortMods(combo.mods).map((m) => MOD_VK[m]), vk];
}

/** RegisterHotKey fsModifiers for the combo (without MOD_NOREPEAT). */
export const comboModifierFlags = (combo: KeyCombo): number => combo.mods.reduce((flags, m) => flags | MOD_FLAG[m], 0);

/** A stable identity for a combo, independent of modifier order. */
export const comboId = (combo: KeyCombo): string => [...sortMods(combo.mods), combo.key].join('+');
