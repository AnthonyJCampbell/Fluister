// Platform.hotkeys for Windows (SPEC §3.3, §4.2). Key-down from Electron's globalShortcut, which consumes the combo.
// Toggle mode only (D24): capabilities().keyUp is false and up() is never called. Auto-repeats are dropped
// (repeat-filter.ts). The combo names a physical key; its virtual key is looked up in the current keyboard layout at
// each registration, so a layout change at run time needs reregisterAll(). Electron cannot name the Pause key (nor some
// layout-specific keys), so those are registered with RegisterHotKey (MOD_NOREPEAT) on a window of ours instead;
// without such a window they are `invalid`.
// Electron objects are passed in (S16 wires them), so this module runs under Vitest.
import type { HotkeyId, KeyCombo, Platform, Result } from '@fluister/core/contracts/index';
import { CANCEL_COMBO } from '@fluister/core/settings/defaults';
import { isValidCombo } from '@fluister/core/settings/schema';
import * as keyboard from '../win32/keyboard';
import {
  acceleratorFor,
  comboId,
  comboModifierFlags,
  keyByCode,
  layoutVirtualKey,
  type LayoutLookup,
} from './combo-map';
import { RepeatFilter } from './repeat-filter';

/** The part of Electron's globalShortcut this module uses. */
export interface GlobalShortcutLike {
  /** False when another program holds the combo; throws for an accelerator Electron cannot parse. */
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

/** The part of an Electron BrowserWindow (any hidden window of ours) needed for RegisterHotKey. */
export interface HotkeyWindow {
  /** A destroyed Electron window throws on every other member. */
  isDestroyed(): boolean;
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
  /** For keys Electron cannot name (Pause, some layout-specific keys). */
  window?: HotkeyWindow;
  native?: NativeHotkeyApi;
  /** Virtual key of a scan code in the current keyboard layout. */
  layout?: LayoutLookup;
  repeatTiming?: () => keyboard.RepeatTiming;
  now?: () => number;
}

export type RegisterError = 'in_use' | 'invalid' | 'permission';
type Handlers = { down(): void; up(): void };

export type WindowsHotkeys = Platform['hotkeys'] & {
  /**
   * Registers every current shortcut again with the OS (§4.2: on resume from sleep). Returns the result per id;
   * an id that fails stays known, so a later call can try again. Also needed after a keyboard layout change.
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
/** Numpad keys that double as navigation keys. */
const NUMPAD_DUAL = /^Numpad([0-9]|Decimal)$/;

const ok: Result<void, never> = { ok: true, value: undefined };
const err = (error: RegisterError): Result<void, RegisterError> => ({ ok: false, error });

export function createWindowsHotkeys(deps: WindowsHotkeysDeps): WindowsHotkeys {
  const native = deps.native ?? realNative;
  const layout = deps.layout ?? keyboard.virtualKeyForScan;
  const filter = new RepeatFilter(deps.repeatTiming ?? keyboard.repeatTiming, deps.now ?? (() => performance.now()));
  const bindings = new Map<HotkeyId, Binding>();
  const nativeHandlers = new Map<number, () => void>();
  let nextNativeId = 0;
  let hooked = false;

  function windowHandle(): bigint | null {
    if (deps.window === undefined || deps.window.isDestroyed()) return null;
    const buf = deps.window.getNativeWindowHandle();
    return buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0));
  }

  function hook(): void {
    if (hooked || deps.window === undefined || deps.window.isDestroyed()) return;
    deps.window.hookWindowMessage(keyboard.WM_HOTKEY, (wParam) => {
      const id = wParam.length >= 8 ? Number(wParam.readBigUInt64LE(0)) : wParam.readUInt32LE(0);
      nativeHandlers.get(id)?.();
    });
    hooked = true;
  }

  function unhookIfIdle(): void {
    if (!hooked || nativeHandlers.size > 0 || deps.window === undefined) return;
    // A destroyed window has lost its hooks already.
    if (!deps.window.isDestroyed()) deps.window.unhookWindowMessage(keyboard.WM_HOTKEY);
    hooked = false;
  }

  /** Releasing is best effort (it also runs at quit): a step that throws must not keep the others held. */
  function attempt(step: () => void): void {
    try {
      step();
    } catch {
      // Nothing left to do for this step; Windows drops our registrations when the process ends.
    }
  }

  /** Registers the combo with the OS; on success returns how, so it can be undone. */
  function registerWithOs(id: HotkeyId, b: Omit<Binding, 'os'>): Result<Binding['os'], RegisterError> {
    const vk = layoutVirtualKey(b.combo.key, layout);
    if (vk === null) return { ok: false, error: 'invalid' };
    const accelerator = acceleratorFor(b.combo.mods, vk);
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
    if (hwnd === null) return { ok: false, error: 'invalid' };
    const nativeId = NATIVE_ID_BASE + (nextNativeId++ % 0x100);
    if (!native.register(hwnd, nativeId, comboModifierFlags(b.combo) | keyboard.MOD_NOREPEAT, vk))
      return { ok: false, error: 'in_use' };
    // MOD_NOREPEAT: the OS sends no repeats here, so no repeat filter.
    nativeHandlers.set(nativeId, () => current()?.on.down());
    hook();
    return { ok: true, value: { kind: 'native', nativeId, hwnd } };
  }

  function unregisterFromOs(b: Binding): void {
    const os = b.os;
    if (os === null) return;
    b.os = null;
    if (os.kind === 'accelerator') {
      attempt(() => deps.globalShortcut.unregister(os.accelerator));
    } else {
      attempt(() => void native.unregister(os.hwnd, os.nativeId));
      nativeHandlers.delete(os.nativeId);
      attempt(unhookIfIdle);
    }
  }

  function validFor(id: HotkeyId, combo: KeyCombo): boolean {
    if (id === 'cancel') return combo.mods.length === 0 && combo.key === CANCEL_COMBO.key;
    return isValidCombo(combo) && keyByCode(combo.key) !== undefined && canFire(combo);
  }

  /** False for combos Windows accepts and then never delivers, because the key arrives as another virtual key. */
  function canFire({ mods, key }: KeyCombo): boolean {
    // Ctrl+Pause arrives as VK_CANCEL (Ctrl+Break).
    if (key === 'Pause') return !mods.includes('ctrl');
    // With Shift held, a numpad digit or decimal point arrives as a navigation key. Without Shift these keys work
    // only with NumLock on.
    return !(NUMPAD_DUAL.test(key) && mods.includes('shift'));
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
      // Release everything first: after a layout change one shortcut's new key can be another's old one.
      for (const b of bindings.values()) {
        unregisterFromOs(b);
        filter.reset(b.key);
      }
      for (const [id, b] of bindings) {
        const r = registerWithOs(id, b);
        if (r.ok) b.os = r.value;
        results.set(id, r.ok ? ok : err(r.error));
      }
      return results;
    },
  };
}
