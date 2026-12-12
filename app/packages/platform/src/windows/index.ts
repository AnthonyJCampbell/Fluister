// The Windows Platform (SPEC §3.3), assembled by S16 from S12's hotkeys, focus, permissions and startup and S13's
// paste. S13's paste receives S12's focus, session-lock and modifier checks as injected functions (§3.3).
//
// Electron objects are passed in, so this file imports nothing from Electron and runs under Vitest. main.ts passes
// `electronClipboard` and `win32Keys` from paste/system.ts as the clipboard and key ports.
import type { Logger, Platform } from '@fluister/core/contracts/index';
import { createWindowsFocus, type FocusWin32, type LockEvents, type WindowsFocus } from './focus/index';
import { createWindowsHotkeys, type WindowsHotkeys, type WindowsHotkeysDeps } from './hotkeys/index';
import { createWindowsPaste, type ClipboardPort, type KeySender, type WindowsPaste } from './paste/index';
import { createWindowsPermissions, type MediaAccess } from './permissions/index';
import { createWindowsStartup, type LoginItems } from './startup/index';
import { anyModifierDown } from './win32/keyboard';

export interface WindowsPlatformDeps {
  hotkeys: WindowsHotkeysDeps;
  /** Electron's powerMonitor (lock events). */
  lockEvents?: LockEvents;
  /** Electron's systemPreferences. */
  mediaAccess?: MediaAccess;
  /** The app's external-link helper (§3.7). */
  openExternal?: (url: string) => void;
  /** Electron's app (login item). */
  loginItems: LoginItems;
  clipboard: ClipboardPort;
  keys: KeySender;
  logger: Logger;
  /** Tests on machines without user32 pass fakes for these two. */
  focusWin32?: FocusWin32;
  anyModifierDown?: () => boolean;
}

export type WindowsPlatform = Platform & {
  os: 'windows';
  hotkeys: WindowsHotkeys;
  focus: WindowsFocus;
  paste: WindowsPaste;
};

export function createWindowsPlatform(deps: WindowsPlatformDeps): WindowsPlatform {
  const focus = createWindowsFocus({
    ...(deps.focusWin32 === undefined ? {} : { win32: deps.focusWin32 }),
    ...(deps.lockEvents === undefined ? {} : { lockEvents: deps.lockEvents }),
  });
  const modifierDown = deps.anyModifierDown ?? anyModifierDown;
  const paste = createWindowsPaste({
    clipboard: deps.clipboard,
    keys: deps.keys,
    logger: deps.logger,
    checks: {
      foregroundTarget: () => focus.foregroundTarget(),
      isSessionLocked: () => focus.isSessionLocked(),
      anyModifierDown: () => modifierDown(),
      // 'unknown' counts as not elevated: deliver then refuses an elevated or unknown target (§4.7 step 2).
      selfElevated: () => focus.selfElevated() === true,
    },
  });
  return {
    os: 'windows',
    hotkeys: createWindowsHotkeys(deps.hotkeys),
    focus,
    paste,
    permissions: createWindowsPermissions({
      ...(deps.mediaAccess === undefined ? {} : { mediaAccess: deps.mediaAccess }),
      ...(deps.openExternal === undefined ? {} : { openExternal: deps.openExternal }),
    }),
    startup: createWindowsStartup(deps.loginItems),
  };
}
