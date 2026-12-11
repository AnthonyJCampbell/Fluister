// Unit tests for Windows focus, permissions and startup with fake Win32 and Electron parts.
import { describe, expect, it } from 'vitest';
import { createWindowsPermissions, MICROPHONE_SETTINGS_URL } from '../permissions/index';
import { createWindowsStartup } from '../startup/index';
import { createWindowsFocus, type FocusWin32, type LockEvents } from './index';

function win32(over: Partial<FocusWin32> = {}): FocusWin32 {
  return {
    foregroundWindow: () => 0x10a2en,
    windowProcessId: () => 500,
    currentProcessId: () => 100,
    processElevation: () => false,
    selfElevation: () => false,
    inputDesktopName: () => 'Default',
    ...over,
  };
}

function lockEvents() {
  const listeners = new Map<string, () => void>();
  const events: LockEvents = { on: (e, l) => listeners.set(e, l) };
  return { events, emit: (e: string) => listeners.get(e)?.() };
}

describe('Windows focus', () => {
  it('returns the window in front with its elevation, as a decimal handle', async () => {
    const focus = createWindowsFocus({ win32: win32({ processElevation: () => true }) });
    expect(await focus.foregroundTarget()).toEqual({ handle: String(0x10a2e), elevated: true });
  });

  it('returns null without a window in front, unknown when the process cannot be read', async () => {
    expect(await createWindowsFocus({ win32: win32({ foregroundWindow: () => null }) }).foregroundTarget()).toBeNull();
    const gone = createWindowsFocus({ win32: win32({ windowProcessId: () => 0 }) });
    expect((await gone.foregroundTarget())?.elevated).toBe('unknown');
    const protectedProcess = createWindowsFocus({ win32: win32({ processElevation: () => 'unknown' }) });
    expect((await protectedProcess.foregroundTarget())?.elevated).toBe('unknown');
  });

  it('uses our own token for our own window', async () => {
    const focus = createWindowsFocus({
      win32: win32({ windowProcessId: () => 100, selfElevation: () => true, processElevation: () => false }),
    });
    expect((await focus.foregroundTarget())?.elevated).toBe(true);
    expect(focus.selfElevated()).toBe(true);
  });

  it('is locked on the lock events, or when the input desktop is not Default', async () => {
    const { events, emit } = lockEvents();
    let desktop: string | null = 'Default';
    const focus = createWindowsFocus({ win32: win32({ inputDesktopName: () => desktop }), lockEvents: events });
    expect(await focus.isSessionLocked()).toBe(false);
    emit('lock-screen');
    expect(await focus.isSessionLocked()).toBe(true); // S1b: desktop reads Default again while still locked
    emit('unlock-screen');
    expect(await focus.isSessionLocked()).toBe(false);
    desktop = null; // secure desktop (lock screen, UAC)
    expect(await focus.isSessionLocked()).toBe(true);
    desktop = 'Winlogon';
    expect(await focus.isSessionLocked()).toBe(true);
    desktop = 'default';
    expect(await focus.isSessionLocked()).toBe(false);
  });
});

describe('Windows permissions', () => {
  it('maps the microphone status and needs nothing else', async () => {
    for (const [electron, ours] of [
      ['granted', 'granted'],
      ['denied', 'denied'],
      ['restricted', 'denied'],
      ['not-determined', 'unknown'],
      ['unknown', 'unknown'],
    ] as const) {
      const p = createWindowsPermissions({ mediaAccess: { getMediaAccessStatus: () => electron } });
      expect(await p.status('microphone')).toBe(ours);
      expect(await p.request('microphone')).toBe(ours);
    }
    const p = createWindowsPermissions();
    expect(await p.status('microphone')).toBe('unknown');
    expect(await p.status('accessibility')).toBe('not_needed');
    expect(await p.request('inputMonitoring')).toBe('not_needed');
    const throwing = createWindowsPermissions({
      mediaAccess: {
        getMediaAccessStatus: () => {
          throw new Error('x');
        },
      },
    });
    expect(await throwing.status('microphone')).toBe('unknown');
  });

  it('opens the microphone privacy page only', () => {
    const opened: string[] = [];
    const p = createWindowsPermissions({ openExternal: (u) => opened.push(u) });
    p.openSettings('microphone');
    p.openSettings('accessibility');
    p.openSettings('inputMonitoring');
    expect(opened).toEqual([MICROPHONE_SETTINGS_URL]);
    expect(MICROPHONE_SETTINGS_URL).toBe('ms-settings:privacy-microphone');
    createWindowsPermissions().openSettings('microphone'); // no opener: no-op
  });
});

describe('Windows startup', () => {
  it('round-trips through the login item', async () => {
    let openAtLogin = false;
    const s = createWindowsStartup({
      getLoginItemSettings: () => ({ openAtLogin }),
      setLoginItemSettings: (v) => {
        openAtLogin = v.openAtLogin;
      },
    });
    expect(await s.get()).toBe(false);
    expect(await s.set(true)).toEqual({ ok: true, value: undefined });
    expect(await s.get()).toBe(true);
  });

  it('is off when Windows will not launch it, although the Run value is there', async () => {
    const disabled = createWindowsStartup({
      getLoginItemSettings: () => ({ openAtLogin: true, executableWillLaunchAtLogin: false }),
      setLoginItemSettings: () => undefined,
    });
    expect(await disabled.get()).toBe(false);
    expect(await disabled.set(true)).toEqual({ ok: false, error: 'failed' });
  });

  it('fails when the write throws or does not take', async () => {
    const throwing = createWindowsStartup({
      getLoginItemSettings: () => {
        throw new Error('x');
      },
      setLoginItemSettings: () => {
        throw new Error('x');
      },
    });
    expect(await throwing.set(true)).toEqual({ ok: false, error: 'failed' });
    expect(await throwing.get()).toBe(false);
    const ignored = createWindowsStartup({
      getLoginItemSettings: () => ({ openAtLogin: false }),
      setLoginItemSettings: () => undefined,
    });
    expect(await ignored.set(true)).toEqual({ ok: false, error: 'failed' });
  });
});
