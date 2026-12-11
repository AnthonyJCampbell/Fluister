// Platform.permissions for Windows (SPEC §3.3). Only the microphone has a permission on Windows (Settings › Privacy
// › Microphone); accessibility and input monitoring are macOS ideas and are `not_needed` here. Windows cannot be
// asked to show a microphone prompt, so request() reports the status. Electron objects are passed in by S16.
import type { PermissionKind, PermissionStatus, Platform } from '@fluister/core/contracts/index';

/** Electron's systemPreferences (getMediaAccessStatus works on Windows and macOS). */
export interface MediaAccess {
  getMediaAccessStatus(mediaType: 'microphone'): string;
}

export interface WindowsPermissionsDeps {
  mediaAccess?: MediaAccess;
  /** The app's external-link helper (§3.7), which allows `ms-settings:privacy-microphone`. */
  openExternal?: (url: string) => void;
}

export const MICROPHONE_SETTINGS_URL = 'ms-settings:privacy-microphone';

export function createWindowsPermissions(deps: WindowsPermissionsDeps = {}): Platform['permissions'] {
  function status(kind: PermissionKind): PermissionStatus {
    if (kind !== 'microphone') return 'not_needed';
    if (deps.mediaAccess === undefined) return 'unknown';
    let value: string;
    try {
      value = deps.mediaAccess.getMediaAccessStatus('microphone');
    } catch {
      return 'unknown';
    }
    if (value === 'granted') return 'granted';
    if (value === 'denied' || value === 'restricted') return 'denied';
    return 'unknown';
  }
  return {
    status: async (kind) => status(kind),
    request: async (kind) => status(kind),
    openSettings(kind) {
      if (kind === 'microphone') deps.openExternal?.(MICROPHONE_SETTINGS_URL);
    },
  };
}
