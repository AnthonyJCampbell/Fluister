// SLICES S12 "Done when": KeyboardEvent.code ↔ accelerator ↔ virtual key, every valid key; cancel = Esc.
import type { KeyCombo, Modifier } from '@fluister/core/contracts/index';
import { CANCEL_COMBO, defaultSettings } from '@fluister/core/settings/defaults';
import { isValidCombo } from '@fluister/core/settings/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  KEYS,
  acceleratorToCode,
  acceleratorToCombo,
  codeToAccelerator,
  codeToVirtualKey,
  comboId,
  comboModifierFlags,
  comboToAccelerator,
  comboToVirtualKeys,
  layoutVirtualKey,
  usLayout,
  virtualKeyToCode,
} from './combo-map';

const MODS: Modifier[] = ['ctrl', 'alt', 'shift', 'meta'];

describe('combo map: every key', () => {
  it.each(KEYS.map((k) => [k.code, k]))('%s maps code ↔ virtual key ↔ accelerator', (_code, k) => {
    expect(codeToVirtualKey(k.code)).toBe(k.vk);
    expect(virtualKeyToCode(k.vk)).toBe(k.code);
    if (k.accelerator === null) {
      expect(codeToAccelerator(k.code)).toBeNull();
    } else {
      expect(codeToAccelerator(k.code)).toBe(k.accelerator);
      expect(acceleratorToCode(k.accelerator)).toBe(k.code);
      expect(acceleratorToCode(k.accelerator.toLowerCase())).toBe(k.code);
    }
    // Every key in the table is a valid non-modifier key under §4.2 (with a modifier).
    expect(isValidCombo({ mods: ['ctrl'], key: k.code })).toBe(true);
  });

  it('has no duplicate codes, virtual keys or accelerators', () => {
    const codes = KEYS.map((k) => k.code);
    const vks = KEYS.map((k) => k.vk);
    const accels = KEYS.flatMap((k) => (k.accelerator === null ? [] : [k.accelerator.toLowerCase()]));
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(vks).size).toBe(vks.length);
    expect(new Set(accels).size).toBe(accels.length);
  });

  it('covers letters, digits, F1–F24, numpad, navigation, punctuation and Pause', () => {
    const codes = new Set(KEYS.map((k) => k.code));
    for (let i = 0; i < 26; i++) expect(codes.has(`Key${String.fromCharCode(65 + i)}`)).toBe(true);
    for (let i = 0; i <= 9; i++) expect(codes.has(`Digit${i}`) && codes.has(`Numpad${i}`)).toBe(true);
    for (let i = 1; i <= 24; i++) expect(codes.has(`F${i}`)).toBe(true);
    for (const c of ['Space', 'Enter', 'Tab', 'Escape', 'ArrowUp', 'PageDown', 'Minus', 'Backquote', 'Pause'])
      expect(codes.has(c)).toBe(true);
  });

  it('gives every typing key its own scan code, and looks only those up in the layout', () => {
    const typing = KEYS.filter((k) => k.scan !== undefined);
    expect(typing).toHaveLength(26 + 10 + 11);
    expect(new Set(typing.map((k) => k.scan)).size).toBe(typing.length);
    for (const k of KEYS) expect(layoutVirtualKey(k.code, usLayout)).toBe(k.vk);
    for (const k of KEYS) expect(layoutVirtualKey(k.code, () => 0)).toBe(k.scan === undefined ? k.vk : null);
    expect(layoutVirtualKey('Nope', usLayout)).toBeNull();
  });

  it('uses the Win32 virtual-key values', () => {
    expect(codeToVirtualKey('KeyA')).toBe(0x41);
    expect(codeToVirtualKey('Digit0')).toBe(0x30);
    expect(codeToVirtualKey('F1')).toBe(0x70);
    expect(codeToVirtualKey('F13')).toBe(0x7c);
    expect(codeToVirtualKey('F24')).toBe(0x87);
    expect(codeToVirtualKey('Space')).toBe(0x20);
    expect(codeToVirtualKey('Escape')).toBe(0x1b);
    expect(codeToVirtualKey('Pause')).toBe(0x13);
    expect(codeToVirtualKey('Numpad5')).toBe(0x65);
    expect(codeToVirtualKey('Semicolon')).toBe(0xba);
  });

  it('knows no modifier keys, lock keys or unknown codes', () => {
    for (const code of ['ShiftLeft', 'ControlRight', 'AltLeft', 'MetaLeft', 'CapsLock', 'NumLock', 'Fn', 'Nope']) {
      expect(codeToVirtualKey(code)).toBeNull();
      expect(codeToAccelerator(code)).toBeNull();
    }
    expect(virtualKeyToCode(0x10)).toBeNull();
    expect(acceleratorToCode('Foo')).toBeNull();
  });
});

describe('combo map: combos', () => {
  it('cancel is plain Esc', () => {
    expect(comboToAccelerator(CANCEL_COMBO)).toBe('Escape');
    expect(comboToVirtualKeys(CANCEL_COMBO)).toEqual([0x1b]);
    expect(acceleratorToCombo('Escape')).toEqual(CANCEL_COMBO);
  });

  it('maps the default shortcut', () => {
    expect(defaultSettings.shortcut.combo).toEqual({ mods: ['ctrl', 'shift'], key: 'Space' });
    expect(comboToAccelerator(defaultSettings.shortcut.combo)).toBe('Control+Shift+Space');
    expect(comboToVirtualKeys(defaultSettings.shortcut.combo)).toEqual([0x11, 0x10, 0x20]);
    expect(comboModifierFlags(defaultSettings.shortcut.combo)).toBe(0x2 | 0x4);
  });

  it('orders modifiers the same way whatever order they come in', () => {
    const a: KeyCombo = { mods: ['shift', 'meta', 'ctrl', 'alt'], key: 'KeyD' };
    expect(comboToAccelerator(a)).toBe('Control+Alt+Shift+Super+D');
    expect(comboId(a)).toBe(comboId({ mods: ['ctrl', 'alt', 'shift', 'meta'], key: 'KeyD' }));
    expect(comboModifierFlags(a)).toBe(0xf);
  });

  it('has no accelerator for Pause, but a virtual key', () => {
    expect(comboToAccelerator({ mods: [], key: 'Pause' })).toBeNull();
    expect(comboToVirtualKeys({ mods: [], key: 'Pause' })).toEqual([0x13]);
  });

  it('rejects accelerators it did not make', () => {
    for (const bad of ['', '+', 'Control+', 'Control+Control+A', 'Hyper+A', 'Control+Foo', 'Control+Shift'])
      expect(acceleratorToCombo(bad)).toBeNull();
    expect(acceleratorToCombo('CmdOrCtrl+shift+space')).toEqual({ mods: ['ctrl', 'shift'], key: 'Space' });
  });

  it('round-trips every valid combo of known keys (property)', () => {
    const named = KEYS.filter((k) => k.accelerator !== null).map((k) => k.code);
    fc.assert(
      fc.property(fc.subarray(MODS, { minLength: 1 }), fc.constantFrom(...named), (mods, key) => {
        const combo: KeyCombo = { mods, key };
        expect(isValidCombo(combo)).toBe(true);
        const accel = comboToAccelerator(combo);
        expect(accel).not.toBeNull();
        const back = acceleratorToCombo(accel!);
        expect(back).not.toBeNull();
        expect(comboId(back!)).toBe(comboId(combo));
        const vks = comboToVirtualKeys(combo)!;
        expect(vks).toHaveLength(mods.length + 1);
        expect(virtualKeyToCode(vks[vks.length - 1]!)).toBe(key);
      }),
    );
  });
});
