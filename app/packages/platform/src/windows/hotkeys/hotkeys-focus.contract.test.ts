// SLICES S12 "Done when": the shared Platform contract suite (SPEC §3.3) against the Windows hotkeys, focus,
// permissions and startup. Paste is S13's and comes from the fake until S16 assembles platform/src/windows/index.ts.
// Under Vitest there is no Electron, so globalShortcut, the login item and media access are stand-ins that behave
// like Electron's (hotkeys.local.test.ts runs the real globalShortcut). On Windows, focus and the RegisterHotKey path
// (Pause) are the real Win32 calls; elsewhere (cloud CI) they are fakes, as SPEC §8.2 allows.
import type { Platform } from '@fluister/core/contracts/index';
import { platformSuite } from '@fluister/core/contracts/suites/index';
import { describe, expect, it } from 'vitest';
import { createFakePlatform } from '../../fake/index';
import { createWindowsFocus, type FocusWin32 } from '../focus/index';
import { createWindowsPermissions } from '../permissions/index';
import { createWindowsStartup } from '../startup/index';
import { virtualKeyForScan } from '../win32/keyboard';
import { KEYS, acceleratorToCombo, usLayout } from './combo-map';
import { createWindowsHotkeys, type GlobalShortcutLike, type HotkeyWindow, type NativeHotkeyApi } from './index';

const onWindows = process.platform === 'win32';

/** Behaves like Electron's globalShortcut: throws for what it cannot parse, false for a combo already held. */
function electronLikeGlobalShortcut(): GlobalShortcutLike {
  const held = new Set<string>();
  return {
    register(accelerator) {
      if (acceleratorToCombo(accelerator) === null)
        throw new Error(`Error processing argument at index 0, conversion failure from ${accelerator}`);
      if (held.has(accelerator)) return false;
      held.add(accelerator);
      return true;
    },
    unregister(accelerator) {
      held.delete(accelerator);
    },
  };
}

/** A window handle of 0 makes RegisterHotKey post to the thread queue: registration is real, delivery is not. */
const threadWindow: HotkeyWindow = {
  isDestroyed: () => false,
  getNativeWindowHandle: () => Buffer.alloc(8),
  hookWindowMessage: () => undefined,
  unhookWindowMessage: () => undefined,
};

function fakeNative(): NativeHotkeyApi {
  const held = new Set<number>();
  return {
    register: (_hwnd, id) => (held.has(id) ? false : (held.add(id), true)),
    unregister: (_hwnd, id) => held.delete(id),
  };
}

const fakeFocusWin32: FocusWin32 = {
  foregroundWindow: () => 4242n,
  windowProcessId: () => 7,
  currentProcessId: () => 1,
  processElevation: () => false,
  selfElevation: () => false,
  inputDesktopName: () => 'Default',
};

function createWindowsPlatform(): Platform {
  let openAtLogin = false;
  return {
    os: 'windows',
    hotkeys: createWindowsHotkeys({
      globalShortcut: electronLikeGlobalShortcut(),
      window: threadWindow,
      ...(onWindows
        ? {}
        : { native: fakeNative(), layout: usLayout, repeatTiming: () => ({ delayMs: 500, periodMs: 33 }) }),
    }),
    focus: createWindowsFocus(onWindows ? {} : { win32: fakeFocusWin32 }),
    paste: createFakePlatform().paste,
    permissions: createWindowsPermissions({ mediaAccess: { getMediaAccessStatus: () => 'granted' } }),
    startup: createWindowsStartup({
      getLoginItemSettings: () => ({ openAtLogin }),
      setLoginItemSettings: (s) => {
        openAtLogin = s.openAtLogin;
      },
    }),
  };
}

describe(`Windows Platform: hotkeys and focus (${onWindows ? 'real Win32' : 'fake Win32'})`, () => {
  platformSuite({ describe, it }, createWindowsPlatform);

  it('says toggle only: no key-up, conflicts detected (D24)', () => {
    expect(createWindowsPlatform().hotkeys.capabilities()).toEqual({ keyUp: false, detectsConflicts: true });
  });

  it('gets a distinct virtual key for every letter key from the keyboard layout', () => {
    // On Windows this is the real MapVirtualKeyExW with the current layout.
    const lookup = onWindows ? virtualKeyForScan : usLayout;
    const letters = KEYS.filter((k) => k.code.startsWith('Key')).map((k) => lookup(k.scan!));
    expect(letters.every((vk) => vk > 0)).toBe(true);
    expect(new Set(letters).size).toBe(26);
  });

  it('reports the window in front as an opaque decimal handle', async () => {
    const target = await createWindowsFocus(onWindows ? {} : { win32: fakeFocusWin32 }).foregroundTarget();
    // A background session may have no window in front; when there is one, its handle is a decimal HWND.
    if (target !== null) expect(target.handle).toMatch(/^[1-9][0-9]*$/);
  });
});
