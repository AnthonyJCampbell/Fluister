// Preload of the Welcome window: named functions only (SPEC §3.7). It uses the `settings` and `shortcut` channels
// (owner S18) that main registers for this window; main validates every payload both ways.
import { contextBridge, ipcRenderer } from 'electron';
import type { Settings, SettingsPatch } from '@fluister/core/contracts/settings';
import type { KeyCombo } from '@fluister/core/contracts/types';

type Saved = { ok: true; value: Settings } | { ok: false; error: 'invalid' | 'disk_full' | 'io' };
type ShortcutResult = { ok: true; value: undefined } | { ok: false; error: 'in_use' | 'invalid' | 'permission' };

contextBridge.exposeInMainWorld('fluisterWelcome', {
  get: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
  update: (patch: SettingsPatch): Promise<Saved> => ipcRenderer.invoke('settings:update', patch),
  onChanged(listener: (settings: Settings) => void): () => void {
    const on = (_e: unknown, s: Settings) => listener(s);
    ipcRenderer.on('settings:changed', on);
    return () => void ipcRenderer.removeListener('settings:changed', on);
  },
  shortcutCapabilities: (): Promise<{ keyUp: boolean; detectsConflicts: boolean }> =>
    ipcRenderer.invoke('shortcut:capabilities'),
  beginCapture: (): Promise<void> => ipcRenderer.invoke('shortcut:beginCapture'),
  endCapture: (): Promise<void> => ipcRenderer.invoke('shortcut:endCapture'),
  setShortcut: (combo: KeyCombo): Promise<ShortcutResult> =>
    ipcRenderer.invoke('shortcut:set', { id: 'dictate', combo }),
});
