import { describe, expect, it } from 'vitest';
import { captureStep, comboKeys, keyName, type KeyInput } from './capture';

const key = (code: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe('captureStep (SPEC §4.2)', () => {
  it('accepts modifiers plus one key', () => {
    expect(captureStep(key('Space', { ctrlKey: true, shiftKey: true }))).toEqual({
      kind: 'combo',
      combo: { mods: ['ctrl', 'shift'], key: 'Space' },
    });
  });

  it('waits while only modifiers are down', () => {
    expect(captureStep(key('ShiftLeft', { shiftKey: true }))).toEqual({ kind: 'pending', mods: ['shift'] });
    expect(captureStep(key('ControlRight', { ctrlKey: true, shiftKey: true }))).toEqual({
      kind: 'pending',
      mods: ['ctrl', 'shift'],
    });
  });

  it('Esc alone cancels; Esc with a modifier is a key', () => {
    expect(captureStep(key('Escape'))).toEqual({ kind: 'cancel' });
    expect(captureStep(key('Escape', { ctrlKey: true }))).toEqual({
      kind: 'combo',
      combo: { mods: ['ctrl'], key: 'Escape' },
    });
  });

  it('a plain letter is invalid, a lone F13-F24 or Pause is valid', () => {
    expect(captureStep(key('KeyA')).kind).toBe('invalid');
    expect(captureStep(key('F12')).kind).toBe('invalid');
    expect(captureStep(key('F13')).kind).toBe('combo');
    expect(captureStep(key('Pause')).kind).toBe('combo');
  });
});

describe('keycap names', () => {
  it('names keys the way they are printed', () => {
    expect(keyName('KeyD')).toBe('D');
    expect(keyName('Digit5')).toBe('5');
    expect(keyName('ArrowLeft')).toBe('Left');
    expect(keyName('Numpad3')).toBe('Num 3');
    expect(keyName('F13')).toBe('F13');
  });

  it('puts modifiers first in a fixed order', () => {
    expect(comboKeys({ mods: ['shift', 'ctrl'], key: 'Space' })).toEqual(['Ctrl', 'Shift', 'Space']);
    expect(comboKeys({ mods: ['meta', 'alt'], key: 'KeyJ' })).toEqual(['Alt', 'Win', 'J']);
  });
});
