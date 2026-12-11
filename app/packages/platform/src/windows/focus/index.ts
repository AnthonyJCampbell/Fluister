// Platform.focus for Windows (SPEC §3.3, §4.7 steps 1–2): the window in front and whether the session is locked.
// The handle is an opaque string (the HWND in decimal) and is never logged.
import type { ForegroundTarget, Platform } from '@fluister/core/contracts/index';
import * as win32 from '../win32/window';

/** The Win32 calls focus needs; tests pass fakes. */
export interface FocusWin32 {
  foregroundWindow(): bigint | null;
  windowProcessId(hwnd: bigint): number;
  currentProcessId(): number;
  processElevation(pid: number): boolean | 'unknown';
  selfElevation(): boolean | 'unknown';
  inputDesktopName(): string | null;
}

/** Electron's powerMonitor, or anything with its lock events. */
export interface LockEvents {
  on(event: 'lock-screen' | 'unlock-screen', listener: () => void): unknown;
}

export interface WindowsFocusDeps {
  win32?: FocusWin32;
  /**
   * powerMonitor. S1b: at the moment of locking the input desktop cannot be opened, but 2 s later it reads
   * "Default" again while still locked, so the lock events are the main signal and the desktop name a second one.
   */
  lockEvents?: LockEvents;
}

export type WindowsFocus = Platform['focus'] & {
  /** Whether Fluister itself runs elevated (§4.7: an elevated target is refused unless we are elevated too). */
  selfElevated(): boolean | 'unknown';
};

export const realFocusWin32: FocusWin32 = win32;

export function createWindowsFocus(deps: WindowsFocusDeps = {}): WindowsFocus {
  const w = deps.win32 ?? realFocusWin32;
  let lockedByEvents = false;
  deps.lockEvents?.on('lock-screen', () => {
    lockedByEvents = true;
  });
  deps.lockEvents?.on('unlock-screen', () => {
    lockedByEvents = false;
  });

  function elevationOf(hwnd: bigint): boolean | 'unknown' {
    const pid = w.windowProcessId(hwnd);
    if (pid === 0) return 'unknown';
    return pid === w.currentProcessId() ? w.selfElevation() : w.processElevation(pid);
  }

  return {
    async foregroundTarget(): Promise<ForegroundTarget | null> {
      const hwnd = w.foregroundWindow();
      if (hwnd === null) return null;
      return { handle: hwnd.toString(10), elevated: elevationOf(hwnd) };
    },
    async isSessionLocked(): Promise<boolean> {
      if (lockedByEvents) return true;
      const name = w.inputDesktopName();
      // null: the secure desktop (lock screen, UAC prompt) holds input and cannot be opened from our session.
      return name === null || name.toLowerCase() !== 'default';
    },
    selfElevated: () => w.selfElevation(),
  };
}
