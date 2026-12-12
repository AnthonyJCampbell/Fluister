// The typed view of window.fluisterSettings (preload/settings.ts) and the hook every page uses.
import type { Settings, SettingsPatch } from '@fluister/core/contracts/settings';
import type { KeyCombo } from '@fluister/core/contracts/types';
import { useCallback, useEffect, useState } from 'react';
import type { SettingsPage } from '../shared/ipc/settings';

export type Hotkey = 'dictate' | 'pasteLast' | 'cycleLanguage';
export type Saved = { ok: true; value: Settings } | { ok: false; error: 'invalid' | 'disk_full' | 'io' };
export type ShortcutResult = { ok: true; value: undefined } | { ok: false; error: 'in_use' | 'invalid' | 'permission' };

export interface Bridge {
  get(): Promise<Settings>;
  update(patch: SettingsPatch): Promise<Saved>;
  onChanged(listener: (settings: Settings) => void): () => void;
  onNavigate(listener: (page: SettingsPage) => void): () => void;
  pendingPage(): Promise<SettingsPage | null>;
  devices(): Promise<{ id: string; label: string }[]>;
  micPermission(): Promise<'granted' | 'denied' | 'unknown' | 'not_needed'>;
  meterStart(): void;
  meterStop(): void;
  onLevel(listener: (peakDbfs: number) => void): () => void;
  shortcutCapabilities(): Promise<{ keyUp: boolean; detectsConflicts: boolean }>;
  beginCapture(): Promise<void>;
  endCapture(): Promise<void>;
  setShortcut(id: Hotkey, combo: KeyCombo | null): Promise<ShortcutResult>;
  appInfo(): Promise<{ version: string; commit: string; os: 'windows' | 'mac' }>;
  openLogFolder(): Promise<void>;
  openExternal(link: 'privacyMicrophone'): Promise<boolean>;
}

/** Looked up on each call, so importing a page (the registry unit test) does not need the preload's window. */
export const bridge: Bridge = new Proxy({} as Bridge, {
  get: (_target, name) =>
    (window as unknown as { fluisterSettings: Record<string | symbol, unknown> }).fluisterSettings[name],
});

export interface SettingsState {
  settings: Settings | null;
  /** Set when the last save failed; cleared by the next successful one. */
  saveFailed: boolean;
  update(patch: SettingsPatch): Promise<void>;
}

/** Settings as main holds them; `update` saves and the answer (or `settings:changed`) refreshes the page. */
export function useSettings(): SettingsState {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const off = bridge.onChanged((s) => live && setSettings(s));
    void bridge.get().then((s) => live && setSettings(s));
    return () => {
      live = false;
      off();
    };
  }, []);
  const update = useCallback(async (patch: SettingsPatch) => {
    const saved = await bridge.update(patch);
    setSaveFailed(!saved.ok);
    if (saved.ok) setSettings(saved.value);
  }, []);
  return { settings, saveFailed, update };
}
