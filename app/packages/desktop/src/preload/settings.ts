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
  onChanged(listener: (settings: Settings) => void): () => void {
    const on = (_e: unknown, s: Settings) => listener(s);
    ipcRenderer.on('settings:changed', on);
    return () => void ipcRenderer.removeListener('settings:changed', on);
  },
  onNavigate(listener: (page: SettingsPage) => void): () => void {
    const on = (_e: unknown, p: { page: SettingsPage }) => listener(p.page);
    ipcRenderer.on('settings:navigate', on);
    return () => void ipcRenderer.removeListener('settings:navigate', on);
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
  onLevel(listener: (peakDbfs: number) => void): () => void {
    const on = (_e: unknown, l: { peakDbfs: number }) => listener(l.peakDbfs);
    ipcRenderer.on('settings:level', on);
    return () => void ipcRenderer.removeListener('settings:level', on);
  },
  shortcutCapabilities: (): Promise<{ keyUp: boolean; detectsConflicts: boolean }> =>
    ipcRenderer.invoke('shortcut:capabilities'),
  beginCapture: (): Promise<void> => ipcRenderer.invoke('shortcut:beginCapture'),
  endCapture: (): Promise<void> => ipcRenderer.invoke('shortcut:endCapture'),
  setShortcut: (id: Hotkey, combo: KeyCombo | null): Promise<ShortcutResult> =>
    ipcRenderer.invoke('shortcut:set', { id, combo }),
  appInfo: (): Promise<{ version: string; commit: string; os: 'windows' | 'mac' }> => ipcRenderer.invoke('app:info'),
  openLogFolder: (): Promise<void> => ipcRenderer.invoke('app:openLogFolder'),
  models: {
    list: (): Promise<unknown[]> => ipcRenderer.invoke('models:list'),
    download: (id: string): Promise<unknown> => ipcRenderer.invoke('models:download', { id }),
    cancel: (id: string): Promise<void> => ipcRenderer.invoke('models:cancel', { id }),
    remove: (id: string): Promise<unknown> => ipcRenderer.invoke('models:delete', { id }),
    use: (id: string): Promise<unknown> => ipcRenderer.invoke('models:use', { id }),
    onProgress(
      listener: (p: { id: string; phase: 'downloading' | 'verifying'; fraction: number }) => void,
    ): () => void {
      const on = (_e: unknown, p: { id: string; phase: 'downloading' | 'verifying'; fraction: number }) => listener(p);
      ipcRenderer.on('models:progress', on);
      return () => void ipcRenderer.removeListener('models:progress', on);
    },
    onChanged(listener: () => void): () => void {
      const on = () => listener();
      ipcRenderer.on('models:changed', on);
      return () => void ipcRenderer.removeListener('models:changed', on);
    },
  },
  history: {
    list: (): Promise<unknown> => ipcRenderer.invoke('history:list'),
    copy: (id: string): Promise<unknown> => ipcRenderer.invoke('history:copy', { id }),
    delete: (id: string): Promise<unknown> => ipcRenderer.invoke('history:delete', { id }),
    clear: (): Promise<unknown> => ipcRenderer.invoke('history:clear'),
    onChanged(listener: () => void): () => void {
      const on = () => listener();
      ipcRenderer.on('history:changed', on);
      return () => void ipcRenderer.removeListener('history:changed', on);
    },
  },
  openExternal: (link: 'privacyMicrophone'): Promise<boolean> => ipcRenderer.invoke('app:openExternal', { link }),
});
