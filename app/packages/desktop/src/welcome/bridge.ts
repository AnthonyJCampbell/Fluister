// The typed view of window.fluisterWelcome (preload/welcome.ts).
import type { Settings, SettingsPatch } from '@fluister/core/contracts/settings';
import type { KeyCombo } from '@fluister/core/contracts/types';
import { useEffect, useState } from 'react';

export type Saved = { ok: true; value: Settings } | { ok: false; error: 'invalid' | 'disk_full' | 'io' };
export type ShortcutResult = { ok: true; value: undefined } | { ok: false; error: 'in_use' | 'invalid' | 'permission' };

export interface Bridge {
  get(): Promise<Settings>;
  update(patch: SettingsPatch): Promise<Saved>;
  onChanged(listener: (settings: Settings) => void): () => void;
  shortcutCapabilities(): Promise<{ keyUp: boolean; detectsConflicts: boolean }>;
  beginCapture(): Promise<void>;
  endCapture(): Promise<void>;
  setShortcut(combo: KeyCombo): Promise<ShortcutResult>;
}

export const bridge: Bridge = new Proxy({} as Bridge, {
  get: (_target, name) =>
    (window as unknown as { fluisterWelcome: Record<string | symbol, unknown> }).fluisterWelcome[name],
});

/** Settings as main holds them, kept fresh by `settings:changed`. */
export function useSettings(): Settings | null {
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    let live = true;
    const off = bridge.onChanged((s) => live && setSettings(s));
    void bridge.get().then((s) => live && setSettings(s));
    return () => {
      live = false;
      off();
    };
  }, []);
  return settings;
}
