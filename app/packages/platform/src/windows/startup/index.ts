// Platform.startup for Windows (SPEC §3.3, setting `launchAtLogin` §4.10): Electron's login item, which on Windows
// is a value under HKCU\...\CurrentVersion\Run. Electron's app is passed in by S16, so this runs under Vitest.
import type { Platform } from '@fluister/core/contracts/index';

/** The part of Electron's `app` this module uses. */
export interface LoginItems {
  /**
   * `executableWillLaunchAtLogin` (Windows) is false when the Run value exists but is switched off in Task Manager or
   * Settings > Apps > Startup; `openAtLogin` stays true then.
   */
  getLoginItemSettings(): { openAtLogin: boolean; executableWillLaunchAtLogin?: boolean };
  setLoginItemSettings(settings: { openAtLogin: boolean }): void;
}

export function createWindowsStartup(loginItems: LoginItems): Platform['startup'] {
  const read = (): boolean | null => {
    try {
      const settings = loginItems.getLoginItemSettings();
      return (settings.executableWillLaunchAtLogin ?? settings.openAtLogin) === true;
    } catch {
      return null;
    }
  };
  return {
    get: async () => read() === true,
    async set(enabled) {
      try {
        loginItems.setLoginItemSettings({ openAtLogin: enabled });
      } catch {
        return { ok: false, error: 'failed' };
      }
      // setLoginItemSettings reports nothing; read back to see whether the registry write took.
      return read() === enabled ? { ok: true, value: undefined } : { ok: false, error: 'failed' };
    },
  };
}
