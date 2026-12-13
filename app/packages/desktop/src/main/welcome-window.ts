// The Welcome window (SPEC §5.5): framed, one instance, created only while `firstRunDone` is false.
// It reuses the `settings` and `shortcut` IPC domains of S18 on its own webContents. S16's main.ts calls
// registerWelcomeWindow() before ready and showWelcomeIfFirstRun() after the tray exists.
import type { Platform } from '@fluister/core/contracts/platform';
import type { SettingsStore } from '@fluister/core/contracts/stores';
import type { KeyCombo, Result } from '@fluister/core/contracts/types';
import { settingsChannels } from '../shared/ipc/settings';
import { emit } from './ipc/register';
import { registerSettingsIpc } from './ipc/settings';
import { registerShortcutIpc } from './ipc/shortcut';
import { createWindow, isOurSender, registerWindowKind, type WindowContext } from './windows';
import type { BrowserWindow } from 'electron';

export const WELCOME_KIND = 'welcome';

export function registerWelcomeWindow(): void {
  registerWindowKind({
    kind: WELCOME_KIND,
    page: 'welcome',
    preload: 'welcome',
    options: {
      width: 560,
      height: 680,
      minWidth: 480,
      minHeight: 560,
      title: 'Welcome to Fluister',
      autoHideMenuBar: true,
    },
  });
}

export interface WelcomeWindowDeps {
  settings: SettingsStore;
  platform: Pick<Platform, 'startup'>;
  applyShortcut(id: 'dictate', combo: KeyCombo): Result<void, 'in_use' | 'invalid' | 'permission'>;
  /** While a combo is being captured no shortcut may fire; afterwards they are registered again. */
  suspendShortcuts(): void;
  resumeShortcuts(): void;
  capabilities(): { keyUp: boolean; detectsConflicts: boolean };
}

export interface WelcomeWindow {
  readonly window: BrowserWindow;
  show(): void;
  dispose(): void;
}

export function createWelcomeWindow(ctx: WindowContext, deps: WelcomeWindowDeps): WelcomeWindow {
  const win = createWindow(WELCOME_KIND, ctx);
  const isOurs = (e: { senderFrame?: { url: string } | null }) => isOurSender(win.webContents, e.senderFrame?.url);
  let capturing = false;
  const endCapture = (): void => {
    if (!capturing) return;
    capturing = false;
    deps.resumeShortcuts();
  };

  const ipc = win.webContents.ipc;
  const regs = [
    registerSettingsIpc(ipc, isOurs, {
      get: () => deps.settings.get(),
      update: async (patch) => {
        // Launch at sign-in lives in the OS; set it first and store the value only if Windows accepted it.
        if (patch.launchAtLogin !== undefined) {
          const set = await deps.platform.startup.set(patch.launchAtLogin);
          if (!set.ok) return { ok: false as const, error: 'io' as const };
        }
        return deps.settings.update(patch);
      },
    }),
    registerShortcutIpc(ipc, isOurs, {
      capabilities: () => deps.capabilities(),
      beginCapture: () => {
        if (capturing) return;
        capturing = true;
        deps.suspendShortcuts();
      },
      endCapture: () => {
        endCapture();
        return undefined;
      },
      set: async ({ id, combo }) => {
        // The welcome only sets the dictation shortcut.
        if (id !== 'dictate' || combo === null) return { ok: false as const, error: 'invalid' as const };
        const applied = deps.applyShortcut('dictate', combo);
        if (!applied.ok) return applied;
        const saved = await deps.settings.update({ shortcut: { combo } });
        return saved.ok ? { ok: true as const, value: undefined } : { ok: false as const, error: 'invalid' as const };
      },
    }),
  ];

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    endCapture();
    stopChanges();
    for (const r of regs) r.dispose();
    if (!win.isDestroyed()) win.destroy();
  };

  const stopChanges = deps.settings.onChange((s) => {
    if (win.isDestroyed()) return;
    emit(win.webContents, settingsChannels.changed, s);
    // Done sets firstRunDone; the window has served its purpose.
    if (s.firstRunDone) dispose();
  });
  // Closing without Done keeps firstRunDone false: the window comes back at the next start.
  win.on('closed', dispose);
  win.webContents.on('render-process-gone', () => {
    endCapture();
    if (!win.isDestroyed()) win.webContents.reload();
  });

  return {
    window: win,
    show() {
      if (win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    },
    dispose,
  };
}

/** Shows the Welcome window only when the first run is not done yet; returns it, or null. */
export function showWelcomeIfFirstRun(ctx: WindowContext, deps: WelcomeWindowDeps): WelcomeWindow | null {
  if (deps.settings.get().firstRunDone) return null;
  const welcome = createWelcomeWindow(ctx, deps);
  welcome.show();
  return welcome;
}
