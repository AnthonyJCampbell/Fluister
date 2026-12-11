// Platform.hotkeys for Windows (SPEC §3.3, §4.2). Key-down from Electron's globalShortcut, which consumes the combo.
// Toggle mode only (D24): capabilities().keyUp is false and up() is never called. Auto-repeats are dropped
// (repeat-filter.ts). Electron cannot name the Pause key, so a combo whose key has no accelerator is registered with
// RegisterHotKey (MOD_NOREPEAT) on a window of ours instead; without such a window it is `invalid`.
// Electron objects are passed in (S16 wires them), so this module runs under Vitest.
import type { HotkeyId, KeyCombo, Platform, Result } from '@fluister/core/contracts/index';
import { CANCEL_COMBO } from '@fluister/core/settings/defaults';
import { isValidCombo } from '@fluister/core/settings/schema';
import * as keyboard from '../win32/keyboard';
import { comboId, comboModifierFlags, comboToAccelerator, keyByCode } from './combo-map';
import { RepeatFilter } from './repeat-filter';

/** The part of Electron's globalShortcut this module uses. */
export interface GlobalShortcutLike {
  /** False when another program holds the combo; throws for an accelerator Electron cannot parse. */
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

/** The part of an Electron BrowserWindow (any hidden window of ours) needed for RegisterHotKey. */
export interface HotkeyWindow {
  getNativeWindowHandle(): Buffer;
  hookWindowMessage(message: number, callback: (wParam: Buffer, lParam: Buffer) => void): void;
  unhookWindowMessage(message: number): void;
}

export interface NativeHotkeyApi {
  register(hwnd: bigint, id: number, modifiers: number, vk: number): boolean;
  unregister(hwnd: bigint, id: number): boolean;
}

export interface WindowsHotkeysDeps {
  globalShortcut: GlobalShortcutLike;
  /** For keys Electron cannot name (Pause). */
  window?: HotkeyWindow;
  native?: NativeHotkeyApi;
  repeatTiming?: () => keyboard.RepeatTiming;
  now?: () => number;
}

export type RegisterError = 'in_use' | 'invalid' | 'permission';
type Handlers = { down(): void; up(): void };

export type WindowsHotkeys = Platform['hotkeys'] & {
  /**
   * Registers every current shortcut again with the OS (§4.2: on resume from sleep). Returns the result per id;
   * an id that fails stays known, so a later call can try again.
   */
  reregisterAll(): Map<HotkeyId, Result<void, RegisterError>>;
};

interface Binding {
  combo: KeyCombo;
  key: string;
  on: Handlers;
  os: { kind: 'accelerator'; accelerator: string } | { kind: 'native'; nativeId: number; hwnd: bigint } | null;
}

const realNative: NativeHotkeyApi = { register: keyboard.registerHotKey, unregister: keyboard.unregisterHotKey };
/** RegisterHotKey ids for applications are 0x0000–0xBFFF. */
const NATIVE_ID_BASE = 0x5100;

const ok: Result<void, never> = { ok: true, value: undefined };
const err = (error: RegisterError): Result<void, RegisterError> => ({ ok: false, error });

export function createWindowsHotkeys(deps: WindowsHotkeysDeps): WindowsHotkeys {
  const native = deps.native ?? realNative;
  const filter = new RepeatFilter(deps.repeatTiming ?? keyboard.repeatTiming, deps.now ?? (() => performance.now()));
  const bindings = new Map<HotkeyId, Binding>();
  const nativeHandlers = new Map<number, () => void>();
  let nextNativeId = 0;
  let hooked = false;

  function windowHandle(): bigint | null {
    if (deps.window === undefined) return null;
    const buf = deps.window.getNativeWindowHandle();
    return buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0));
  }

  function hook(): void {
    if (hooked || deps.window === undefined) return;
    deps.window.hookWindowMessage(keyboard.WM_HOTKEY, (wParam) => {
      const id = wParam.length >= 8 ? Number(wParam.readBigUInt64LE(0)) : wParam.readUInt32LE(0);
      nativeHandlers.get(id)?.();
    });
    hooked = true;
  }

  function unhookIfIdle(): void {
    if (!hooked || nativeHandlers.size > 0 || deps.window === undefined) return;
    deps.window.unhookWindowMessage(keyboard.WM_HOTKEY);
    hooked = false;
  }

  /** Registers the combo with the OS; on success returns how, so it can be undone. */
  function registerWithOs(id: HotkeyId, b: Omit<Binding, 'os'>): Result<Binding['os'], RegisterError> {
    const accelerator = comboToAccelerator(b.combo);
    // Look the binding up at fire time: register() may have swapped the handlers since.
    const current = () => {
      const now = bindings.get(id);
      return now !== undefined && now.key === b.key ? now : undefined;
    };
    const fire = () => {
      const now = current();
      if (now !== undefined && filter.accept(b.key)) now.on.down();
    };
    if (accelerator !== null) {
      let registered: boolean;
      try {
        registered = deps.globalShortcut.register(accelerator, fire);
      } catch {
        return { ok: false, error: 'invalid' };
      }
      return registered ? { ok: true, value: { kind: 'accelerator', accelerator } } : { ok: false, error: 'in_use' };
    }
    const hwnd = windowHandle();
    const vk = keyByCode(b.combo.key)?.vk;
    if (hwnd === null || vk === undefined) return { ok: false, error: 'invalid' };
    const nativeId = NATIVE_ID_BASE + (nextNativeId++ % 0x100);
    if (!native.register(hwnd, nativeId, comboModifierFlags(b.combo) | keyboard.MOD_NOREPEAT, vk))
      return { ok: false, error: 'in_use' };
    // MOD_NOREPEAT: the OS sends no repeats here, so no repeat filter.
    nativeHandlers.set(nativeId, () => current()?.on.down());
    hook();
    return { ok: true, value: { kind: 'native', nativeId, hwnd } };
  }

  function unregisterFromOs(b: Binding): void {
    if (b.os === null) return;
    if (b.os.kind === 'accelerator') {
      deps.globalShortcut.unregister(b.os.accelerator);
    } else {
      native.unregister(b.os.hwnd, b.os.nativeId);
      nativeHandlers.delete(b.os.nativeId);
      unhookIfIdle();
    }
    b.os = null;
  }

  function validFor(id: HotkeyId, combo: KeyCombo): boolean {
    if (id === 'cancel') return combo.mods.length === 0 && combo.key === CANCEL_COMBO.key;
    return isValidCombo(combo) && keyByCode(combo.key) !== undefined;
  }

  return {
    capabilities: () => ({ keyUp: false, detectsConflicts: true }),

    register(id, combo, on) {
      if (!validFor(id, combo)) return err('invalid');
      const key = comboId(combo);
      for (const [other, b] of bindings) if (other !== id && b.key === key) return err('in_use');
      const current = bindings.get(id);
      if (current !== undefined && current.key === key && current.os !== null) {
        current.on = on;
        return ok;
      }
      const next = { combo: { mods: [...combo.mods], key: combo.key }, key, on };
      // Register the new combo before letting go of the old one, so a failure leaves the old shortcut working.
      const r = registerWithOs(id, next);
      if (!r.ok) return err(r.error);
      if (current !== undefined) {
        unregisterFromOs(current);
        filter.reset(current.key);
      }
      bindings.set(id, { ...next, os: r.value });
      return ok;
    },

    unregister(id) {
      const b = bindings.get(id);
      if (b === undefined) return;
      bindings.delete(id);
      unregisterFromOs(b);
      filter.reset(b.key);
    },

    unregisterAll() {
      for (const id of [...bindings.keys()]) this.unregister(id);
    },

    reregisterAll() {
      const results = new Map<HotkeyId, Result<void, RegisterError>>();
      for (const [id, b] of bindings) {
        unregisterFromOs(b);
        filter.reset(b.key);
        const r = registerWithOs(id, b);
        if (r.ok) b.os = r.value;
        results.set(id, r.ok ? ok : err(r.error));
      }
      return results;
    },
  };
}
