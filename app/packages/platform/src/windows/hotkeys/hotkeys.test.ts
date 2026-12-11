// Unit tests for the Windows hotkeys beyond the shared contract: repeats, swapping combos, the RegisterHotKey path
// for Pause, re-registering on resume. Electron and Win32 are fakes here; hotkeys.local.test.ts uses the real ones.
import type { KeyCombo } from '@fluister/core/contracts/index';
import { describe, expect, it, vi } from 'vitest';
import { repeatTimingFrom } from '../win32/keyboard';
import { createWindowsHotkeys, type GlobalShortcutLike, type HotkeyWindow, type NativeHotkeyApi } from './index';
import { DELAY_MARGIN_MS, PERIOD_MARGIN_MS, RepeatFilter } from './repeat-filter';

const COMBO: KeyCombo = { mods: ['ctrl', 'shift'], key: 'Space' };
const OTHER: KeyCombo = { mods: ['ctrl', 'alt'], key: 'Space' };
const PAUSE: KeyCombo = { mods: [], key: 'Pause' };
const TIMING = { delayMs: 500, periodMs: 33 };

function fakeShortcuts(taken: string[] = []) {
  const callbacks = new Map<string, () => void>();
  const gs: GlobalShortcutLike = {
    register: vi.fn((accel: string, cb: () => void) => {
      if (accel === 'Explode') throw new Error('conversion failure');
      if (taken.includes(accel) || callbacks.has(accel)) return false;
      callbacks.set(accel, cb);
      return true;
    }),
    unregister: vi.fn((accel: string) => {
      callbacks.delete(accel);
    }),
  };
  return { gs, callbacks, fire: (accel: string) => callbacks.get(accel)?.() };
}

function fakeWindow() {
  let hook: ((w: Buffer, l: Buffer) => void) | null = null;
  const handle = Buffer.alloc(8);
  handle.writeBigUInt64LE(0x1234n);
  const win: HotkeyWindow = {
    getNativeWindowHandle: () => handle,
    hookWindowMessage: vi.fn((_msg, cb) => {
      hook = cb;
    }),
    unhookWindowMessage: vi.fn(() => {
      hook = null;
    }),
  };
  const send = (id: number) => {
    const w = Buffer.alloc(8);
    w.writeBigUInt64LE(BigInt(id));
    hook?.(w, Buffer.alloc(8));
  };
  return { win, send, hooked: () => hook !== null };
}

function fakeNative(fail = false) {
  const held = new Map<number, { hwnd: bigint; mods: number; vk: number }>();
  const api: NativeHotkeyApi = {
    register: (hwnd, id, mods, vk) => (fail ? false : (held.set(id, { hwnd, mods, vk }), true)),
    unregister: (_hwnd, id) => held.delete(id),
  };
  return { api, held };
}

function setup(opts: { taken?: string[]; window?: boolean; nativeFails?: boolean } = {}) {
  let now = 0;
  const s = fakeShortcuts(opts.taken);
  const w = fakeWindow();
  const n = fakeNative(opts.nativeFails);
  const hotkeys = createWindowsHotkeys({
    globalShortcut: s.gs,
    ...(opts.window === false ? {} : { window: w.win }),
    native: n.api,
    repeatTiming: () => TIMING,
    now: () => now,
  });
  return { hotkeys, s, w, n, advance: (ms: number) => (now += ms) };
}

const handlers = () => ({ down: vi.fn(), up: vi.fn() });

describe('Windows hotkeys', () => {
  it('registers through globalShortcut with the mapped accelerator and fires down, never up', () => {
    const { hotkeys, s } = setup();
    const on = handlers();
    expect(hotkeys.register('dictate', COMBO, on)).toEqual({ ok: true, value: undefined });
    expect(s.gs.register).toHaveBeenCalledWith('Control+Shift+Space', expect.any(Function));
    s.fire('Control+Shift+Space');
    expect(on.down).toHaveBeenCalledTimes(1);
    expect(on.up).not.toHaveBeenCalled();
  });

  it('maps a refused registration to in_use and a parse failure to invalid', () => {
    const { hotkeys } = setup({ taken: ['Control+Shift+Space'] });
    expect(hotkeys.register('dictate', COMBO, handlers())).toEqual({ ok: false, error: 'in_use' });
    expect(hotkeys.register('dictate', { mods: ['ctrl'], key: 'CapsLock' }, handlers())).toEqual({
      ok: false,
      error: 'invalid',
    });
    const bad = setup();
    bad.s.gs.register = () => {
      throw new Error('conversion failure');
    };
    expect(bad.hotkeys.register('dictate', OTHER, handlers())).toEqual({ ok: false, error: 'invalid' });
  });

  it('accepts only plain Esc for cancel', () => {
    const { hotkeys } = setup();
    expect(hotkeys.register('cancel', { mods: ['ctrl'], key: 'Escape' }, handlers()).ok).toBe(false);
    expect(hotkeys.register('cancel', { mods: [], key: 'KeyD' }, handlers()).ok).toBe(false);
    expect(hotkeys.register('cancel', { mods: [], key: 'Escape' }, handlers()).ok).toBe(true);
    // Esc on its own is not a valid shortcut for the other ids (§4.2).
    expect(hotkeys.register('dictate', { mods: [], key: 'Escape' }, handlers())).toEqual({
      ok: false,
      error: 'invalid',
    });
  });

  it('drops auto-repeats and accepts the next real press', () => {
    const { hotkeys, s, advance } = setup();
    const on = handlers();
    hotkeys.register('dictate', COMBO, on);
    s.fire('Control+Shift+Space'); // press
    advance(TIMING.delayMs); // first repeat
    s.fire('Control+Shift+Space');
    for (let i = 0; i < 30; i++) {
      advance(TIMING.periodMs);
      s.fire('Control+Shift+Space');
    }
    expect(on.down).toHaveBeenCalledTimes(1);
    advance(TIMING.periodMs + PERIOD_MARGIN_MS + 1); // released, pressed again
    s.fire('Control+Shift+Space');
    expect(on.down).toHaveBeenCalledTimes(2);
  });

  it('swaps a combo: the new one is registered before the old one is let go', () => {
    const { hotkeys, s } = setup({ taken: ['Control+Alt+Space'] });
    const first = handlers();
    hotkeys.register('dictate', COMBO, first);
    // The new combo is taken: the old one keeps working.
    expect(hotkeys.register('dictate', OTHER, handlers())).toEqual({ ok: false, error: 'in_use' });
    s.fire('Control+Shift+Space');
    expect(first.down).toHaveBeenCalledTimes(1);
    // A free combo replaces it.
    const second = handlers();
    expect(hotkeys.register('dictate', { mods: ['ctrl', 'alt'], key: 'KeyD' }, second).ok).toBe(true);
    expect(s.callbacks.has('Control+Shift+Space')).toBe(false);
    s.fire('Control+Alt+D');
    expect(second.down).toHaveBeenCalledTimes(1);
  });

  it('same combo again only swaps the handlers', () => {
    const { hotkeys, s } = setup();
    const a = handlers();
    const b = handlers();
    hotkeys.register('dictate', COMBO, a);
    expect(hotkeys.register('dictate', { mods: ['shift', 'ctrl'], key: 'Space' }, b).ok).toBe(true);
    expect(s.gs.register).toHaveBeenCalledTimes(1);
    s.fire('Control+Shift+Space');
    expect(a.down).not.toHaveBeenCalled();
    expect(b.down).toHaveBeenCalledTimes(1);
  });

  it('refuses one combo for two ids without asking the OS', () => {
    const { hotkeys, s } = setup();
    hotkeys.register('dictate', COMBO, handlers());
    expect(hotkeys.register('pasteLast', { mods: ['shift', 'ctrl'], key: 'Space' }, handlers())).toEqual({
      ok: false,
      error: 'in_use',
    });
    expect(s.gs.register).toHaveBeenCalledTimes(1);
  });

  it('unregister and unregisterAll release the OS registration and silence callbacks', () => {
    const { hotkeys, s } = setup();
    const on = handlers();
    hotkeys.register('dictate', COMBO, on);
    hotkeys.register('cancel', { mods: [], key: 'Escape' }, handlers());
    const fireDictate = s.callbacks.get('Control+Shift+Space')!;
    hotkeys.unregister('dictate');
    expect(s.gs.unregister).toHaveBeenCalledWith('Control+Shift+Space');
    fireDictate(); // a late WM_HOTKEY after unregister
    expect(on.down).not.toHaveBeenCalled();
    hotkeys.unregister('dictate'); // no-op
    hotkeys.unregisterAll();
    expect(s.callbacks.size).toBe(0);
  });

  it('registers Pause with RegisterHotKey (MOD_NOREPEAT) on the given window', () => {
    const { hotkeys, w, n } = setup();
    const on = handlers();
    expect(hotkeys.register('dictate', PAUSE, on)).toEqual({ ok: true, value: undefined });
    const [id, reg] = [...n.held][0]!;
    expect(reg).toEqual({ hwnd: 0x1234n, mods: 0x4000, vk: 0x13 });
    expect(w.hooked()).toBe(true);
    w.send(id!);
    w.send(id! + 99); // someone else's id: ignored
    expect(on.down).toHaveBeenCalledTimes(1);
    hotkeys.unregister('dictate');
    expect(n.held.size).toBe(0);
    expect(w.hooked()).toBe(false);
    w.send(id!);
    expect(on.down).toHaveBeenCalledTimes(1);
  });

  it('Pause is invalid without a window and in_use when Windows refuses it', () => {
    expect(setup({ window: false }).hotkeys.register('dictate', PAUSE, handlers())).toEqual({
      ok: false,
      error: 'invalid',
    });
    expect(setup({ nativeFails: true }).hotkeys.register('dictate', PAUSE, handlers())).toEqual({
      ok: false,
      error: 'in_use',
    });
  });

  it('with modifiers, Pause carries the modifier flags', () => {
    const { hotkeys, n } = setup();
    hotkeys.register('pasteLast', { mods: ['ctrl', 'alt'], key: 'Pause' }, handlers());
    expect([...n.held.values()][0]!.mods).toBe(0x4000 | 0x2 | 0x1);
  });

  it('reregisterAll registers every shortcut again and reports per id (resume, §4.2)', () => {
    const { hotkeys, s, n } = setup();
    const on = handlers();
    hotkeys.register('dictate', COMBO, on);
    hotkeys.register('pasteLast', PAUSE, handlers());
    const results = hotkeys.reregisterAll();
    expect(results.get('dictate')).toEqual({ ok: true, value: undefined });
    expect(results.get('pasteLast')).toEqual({ ok: true, value: undefined });
    expect(s.gs.unregister).toHaveBeenCalledWith('Control+Shift+Space');
    expect(s.gs.register).toHaveBeenCalledTimes(2);
    expect(n.held.size).toBe(1);
    s.fire('Control+Shift+Space');
    expect(on.down).toHaveBeenCalledTimes(1);
  });

  it('reregisterAll keeps a failed id, so a later call can retry', () => {
    const { hotkeys, s } = setup();
    hotkeys.register('dictate', COMBO, handlers());
    const original = s.gs.register;
    s.gs.register = () => false;
    expect(hotkeys.reregisterAll().get('dictate')).toEqual({ ok: false, error: 'in_use' });
    s.gs.register = original;
    expect(hotkeys.reregisterAll().get('dictate')).toEqual({ ok: true, value: undefined });
    // A register() of the same combo after a failed re-register tries the OS again.
    s.gs.register = () => false;
    hotkeys.reregisterAll();
    s.gs.register = original;
    expect(hotkeys.register('dictate', COMBO, handlers()).ok).toBe(true);
  });
});

describe('RepeatFilter', () => {
  it('treats a key-down within delay + margin of a press as the first repeat', () => {
    let now = 0;
    const f = new RepeatFilter(
      () => TIMING,
      () => now,
    );
    expect(f.accept('a')).toBe(true);
    now += TIMING.delayMs + DELAY_MARGIN_MS;
    expect(f.accept('a')).toBe(false);
    now += TIMING.periodMs + PERIOD_MARGIN_MS;
    expect(f.accept('a')).toBe(false);
    now += TIMING.periodMs + PERIOD_MARGIN_MS + 1;
    expect(f.accept('a')).toBe(true);
  });

  it('accepts a press later than delay + margin, and keeps shortcuts apart', () => {
    let now = 0;
    const f = new RepeatFilter(
      () => TIMING,
      () => now,
    );
    expect(f.accept('a')).toBe(true);
    expect(f.accept('b')).toBe(true);
    now += TIMING.delayMs + DELAY_MARGIN_MS + 1;
    expect(f.accept('a')).toBe(true);
    f.reset('a');
    expect(f.accept('a')).toBe(true);
  });
});

describe('repeatTimingFrom', () => {
  it('turns the Control Panel settings into milliseconds', () => {
    expect(repeatTimingFrom(1, 31)).toEqual({ delayMs: 500, periodMs: 33 });
    expect(repeatTimingFrom(0, 0)).toEqual({ delayMs: 250, periodMs: 400 });
    expect(repeatTimingFrom(3, 15)).toEqual({ delayMs: 1000, periodMs: 63 });
    expect(repeatTimingFrom(9, -4)).toEqual({ delayMs: 1000, periodMs: 400 });
  });
});
