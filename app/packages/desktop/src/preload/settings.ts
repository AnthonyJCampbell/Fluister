// Preload of the Settings window: named functions only (SPEC §3.7). Main validates every payload both ways.
import { contextBridge, ipcRenderer } from 'electron';
import type { Settings, SettingsPatch } from '@fluister/core/contracts/settings';
import type { KeyCombo } from '@fluister/core/contracts/types';
import type { SettingsPage } from '../shared/ipc/settings';

type Hotkey = 'dictate' | 'pasteLast' | 'cycleLanguage';
type Saved = { ok: true; value: Settings } | { ok: false; error: 'invalid' | 'disk_full' | 'io' };
type ShortcutResult = { ok: true; value: undefined } | { ok: false; error: 'in_use' | 'invalid' | 'permission' };

contextBridge.exposeInMainWorld('fluisterSettings', {
  get: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
  update: (patch: SettingsPatch): Promise<Saved> => ipcRenderer.invoke('settings:update', patch),
  onChanged(listener: (settings: Settings) => void): void {
    ipcRenderer.on('settings:changed', (_e, s: Settings) => listener(s));
  },
  onNavigate(listener: (page: SettingsPage) => void): void {
    ipcRenderer.on('settings:navigate', (_e, p: { page: SettingsPage }) => listener(p.page));
  },
  pendingPage: (): Promise<SettingsPage | null> => ipcRenderer.invoke('settings:pendingPage'),
  devices: (): Promise<{ id: string; label: string }[]> => ipcRenderer.invoke('settings:devices'),
  micPermission: (): Promise<'granted' | 'denied' | 'unknown' | 'not_needed'> =>
    ipcRenderer.invoke('settings:micPermission'),
  meterStart(): void {
    ipcRenderer.send('settings:meterStart');
  },
  meterStop(): void {
    ipcRenderer.send('settings:meterStop');
  },
  onLevel(listener: (peakDbfs: number) => void): void {
    ipcRenderer.on('settings:level', (_e, l: { peakDbfs: number }) => listener(l.peakDbfs));
  },
  shortcutCapabilities: (): Promise<{ keyUp: boolean; detectsConflicts: boolean }> =>
    ipcRenderer.invoke('shortcut:capabilities'),
  beginCapture: (): Promise<void> => ipcRenderer.invoke('shortcut:beginCapture'),
  endCapture: (): Promise<void> => ipcRenderer.invoke('shortcut:endCapture'),
  setShortcut: (id: Hotkey, combo: KeyCombo | null): Promise<ShortcutResult> =>
    ipcRenderer.invoke('shortcut:set', { id, combo }),
  appInfo: (): Promise<{ version: string; commit: string; os: 'windows' | 'mac' }> => ipcRenderer.invoke('app:info'),
  openLogFolder: (): Promise<void> => ipcRenderer.invoke('app:openLogFolder'),
  openExternal: (link: 'privacyMicrophone'): Promise<boolean> => ipcRenderer.invoke('app:openExternal', { link }),
});
