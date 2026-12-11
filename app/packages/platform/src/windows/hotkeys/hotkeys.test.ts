// Unit tests for the Windows hotkeys beyond the shared contract: repeats, swapping combos, the RegisterHotKey path
// for Pause, re-registering on resume. Electron and Win32 are fakes here; hotkeys.local.test.ts uses the real ones.
import type { KeyCombo } from '@fluister/core/contracts/index';
import { describe, expect, it, vi } from 'vitest';
import { repeatTimingFrom, virtualKeyForScan } from '../win32/keyboard';
import { KEYS, usLayout, type LayoutLookup } from './combo-map';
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
  let destroyed = false;
  /** Like Electron: members of a destroyed window throw. */
  const alive = () => {
    if (destroyed) throw new TypeError('Object has been destroyed');
  };
  const handle = Buffer.alloc(8);
  handle.writeBigUInt64LE(0x1234n);
  const win: HotkeyWindow = {
    isDestroyed: () => destroyed,
    getNativeWindowHandle: () => (alive(), handle),
    hookWindowMessage: vi.fn((_msg, cb) => {
      alive();
      hook = cb;
    }),
    unhookWindowMessage: vi.fn(() => {
      alive();
      hook = null;
    }),
  };
  const send = (id: number) => {
    const w = Buffer.alloc(8);
    w.writeBigUInt64LE(BigInt(id));
    hook?.(w, Buffer.alloc(8));
  };
  return { win, send, hooked: () => hook !== null, destroy: () => (destroyed = true) };
}

function fakeNative(fail = false) {
  const held = new Map<number, { hwnd: bigint; mods: number; vk: number }>();
  const api: NativeHotkeyApi = {
    register: (hwnd, id, mods, vk) => (fail ? false : (held.set(id, { hwnd, mods, vk }), true)),
    unregister: (_hwnd, id) => held.delete(id),
  };
  return { api, held };
}

/** French AZERTY, where it differs from US among the keys these tests use. */
const AZERTY = new Map([
  [0x10, 0x41], // KeyQ position: A
  [0x1e, 0x51], // KeyA position: Q
  [0x27, 0x4d], // Semicolon position: M
  [0x35, 0xdf], // Slash position: VK_OEM_8, which Electron cannot name
]);
const azerty: LayoutLookup = (scan) => AZERTY.get(scan) ?? usLayout(scan);

function setup(opts: { taken?: string[]; window?: boolean; nativeFails?: boolean; layout?: LayoutLookup } = {}) {
  let now = 0;
  const s = fakeShortcuts(opts.taken);
  const w = fakeWindow();
  const n = fakeNative(opts.nativeFails);
  const hotkeys = createWindowsHotkeys({
    globalShortcut: s.gs,
    ...(opts.window === false ? {} : { window: w.win }),
    native: n.api,
    layout: opts.layout ?? usLayout,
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

  it('unregisterAll releases everything after the Pause window is destroyed, and when a step throws', () => {
    const { hotkeys, s, w, n } = setup();
    hotkeys.register('pasteLast', PAUSE, handlers());
    hotkeys.register('dictate', COMBO, handlers());
    hotkeys.register('cancel', { mods: [], key: 'Escape' }, handlers());
    w.destroy();
    n.api.unregister = () => {
      throw new Error('native');
    };
    const release = s.gs.unregister;
    s.gs.unregister = vi.fn((accel: string) => {
      release(accel);
      if (accel === 'Control+Shift+Space') throw new Error('electron');
    });
    expect(() => hotkeys.unregisterAll()).not.toThrow();
    expect(s.gs.unregister).toHaveBeenCalledWith('Control+Shift+Space');
    expect(s.gs.unregister).toHaveBeenCalledWith('Escape');
    expect(w.win.unhookWindowMessage).not.toHaveBeenCalled();
    expect(hotkeys.register('pasteLast', PAUSE, handlers())).toEqual({ ok: false, error: 'invalid' });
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
    hotkeys.register('pasteLast', { mods: ['alt', 'shift'], key: 'Pause' }, handlers());
    expect([...n.held.values()][0]).toMatchObject({ mods: 0x4000 | 0x4 | 0x1, vk: 0x13 });
  });

  it('refuses combos Windows would never deliver: Ctrl+Pause, Shift with a numpad digit or decimal', () => {
    const { hotkeys, s, n } = setup();
    const invalid = { ok: false, error: 'invalid' };
    expect(hotkeys.register('dictate', { mods: ['ctrl'], key: 'Pause' }, handlers())).toEqual(invalid);
    expect(hotkeys.register('dictate', { mods: ['ctrl', 'alt'], key: 'Pause' }, handlers())).toEqual(invalid);
    for (const key of [...Array.from({ length: 10 }, (_, i) => `Numpad${i}`), 'NumpadDecimal'])
      expect(hotkeys.register('dictate', { mods: ['ctrl', 'shift'], key }, handlers())).toEqual(invalid);
    expect(n.held.size).toBe(0);
    expect(s.gs.register).not.toHaveBeenCalled();
    // Without Shift the numpad keys register (they fire with NumLock on); the operator keys take Shift.
    expect(hotkeys.register('dictate', { mods: ['ctrl'], key: 'Numpad1' }, handlers()).ok).toBe(true);
    expect(hotkeys.register('pasteLast', { mods: ['shift'], key: 'NumpadAdd' }, handlers()).ok).toBe(true);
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

describe('Windows hotkeys on another keyboard layout', () => {
  const ctrl = (key: string): KeyCombo => ({ mods: ['ctrl'], key });

  it('registers the virtual key the layout gives the physical key (AZERTY)', () => {
    const { hotkeys, s } = setup({ layout: azerty });
    const q = handlers();
    expect(hotkeys.register('dictate', ctrl('KeyQ'), q).ok).toBe(true);
    expect(s.gs.register).toHaveBeenLastCalledWith('Control+A', expect.any(Function));
    expect(hotkeys.register('pasteLast', ctrl('KeyA'), handlers()).ok).toBe(true);
    expect(s.gs.register).toHaveBeenLastCalledWith('Control+Q', expect.any(Function));
    expect(hotkeys.register('cycleLanguage', ctrl('Semicolon'), handlers()).ok).toBe(true);
    expect(s.gs.register).toHaveBeenLastCalledWith('Control+M', expect.any(Function));
    // Clash detection and the repeat filter go by the physical key.
    expect(hotkeys.register('pasteLast', ctrl('KeyQ'), handlers())).toEqual({ ok: false, error: 'in_use' });
    s.fire('Control+A');
    s.fire('Control+A');
    expect(q.down).toHaveBeenCalledTimes(1);
    hotkeys.unregister('dictate');
    expect(s.gs.unregister).toHaveBeenLastCalledWith('Control+A');
  });

  it('uses RegisterHotKey for a virtual key without an accelerator, and is invalid without any', () => {
    const { hotkeys, n } = setup({ layout: azerty });
    expect(hotkeys.register('dictate', ctrl('Slash'), handlers()).ok).toBe(true);
    expect([...n.held.values()][0]!.vk).toBe(0xdf);
    const empty = setup({ layout: () => 0 });
    expect(empty.hotkeys.register('dictate', ctrl('KeyQ'), handlers())).toEqual({ ok: false, error: 'invalid' });
    // Keys outside the typing block do not depend on the layout.
    expect(empty.hotkeys.register('dictate', COMBO, handlers()).ok).toBe(true);
  });

  it('reregisterAll follows a layout change, also when two shortcuts trade keys', () => {
    let current: LayoutLookup = usLayout;
    const { hotkeys, s } = setup({ layout: (scan) => current(scan) });
    const a = handlers();
    hotkeys.register('dictate', ctrl('KeyA'), a);
    hotkeys.register('pasteLast', ctrl('KeyQ'), handlers());
    current = azerty;
    const results = hotkeys.reregisterAll();
    expect([...results.values()].every((r) => r.ok)).toBe(true);
    s.fire('Control+Q');
    expect(a.down).toHaveBeenCalledTimes(1);
  });

  it.runIf(process.platform === 'win32')('asks Windows for the current layout (real MapVirtualKeyExW)', () => {
    const letters = KEYS.filter((k) => k.code.startsWith('Key')).map((k) => virtualKeyForScan(k.scan!));
    expect(letters.every((vk) => vk > 0)).toBe(true);
    expect(new Set(letters).size).toBe(26);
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
