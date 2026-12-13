// The Settings window (SPEC §5.4): framed, 860 × 600 DIP (minimum 640 × 480), one instance. S16 calls
// registerSettingsWindow() before ready and createSettingsWindow() after it, and passes the real parts as deps.
import type { Platform } from '@fluister/core/contracts/platform';
import type { SettingsStore } from '@fluister/core/contracts/stores';
import type { KeyCombo, Result } from '@fluister/core/contracts/types';
import { app, type BrowserWindow } from 'electron';
import { historyChannels } from '../shared/ipc/history';
import { modelsChannels } from '../shared/ipc/models';
import { settingsChannels, type SettingsPage } from '../shared/ipc/settings';
import { registerAppIpc } from './ipc/app';
import { emit } from './ipc/register';
import { createHistoryImpl, registerHistoryIpc, type HistoryIpcDeps } from './ipc/history';
import { createModelsImpl, registerModelsIpc, type ModelsDeps } from './ipc/models';
import { registerSettingsIpc } from './ipc/settings';
import { registerShortcutIpc } from './ipc/shortcut';
import { openExternal } from './security';
import { createWindow, isOurSender, registerWindowKind, type WindowContext } from './windows';

export const SETTINGS_KIND = 'settings';

/** Where each external link id leads (SPEC §3.7: renderers name a link, main knows the URL). */
export const EXTERNAL_LINKS = { privacyMicrophone: 'ms-settings:privacy-microphone' } as const;

export function registerSettingsWindow(): void {
  registerWindowKind({
    kind: SETTINGS_KIND,
    page: 'settings',
    preload: 'settings',
    options: {
      width: 860,
      height: 600,
      minWidth: 640,
      minHeight: 480,
      title: 'Fluister settings',
      autoHideMenuBar: true,
    },
  });
}

/** What the Microphone page's level meter needs; S16 backs it with the recorder window. */
export interface MicMeter {
  start(): void;
  stop(): void;
  onLevel(cb: (peakDbfs: number) => void): () => void;
  /** Called with false when the microphone goes to a dictation and true when the app is idle again. */
  onIdle(cb: (idle: boolean) => void): () => void;
}

export interface SettingsWindowDeps {
  settings: SettingsStore;
  platform: Pick<Platform, 'permissions' | 'startup'>;
  listDevices(): Promise<{ id: string; label: string }[]>;
  meter: MicMeter;
  /** Registers a combo for one shortcut and keeps its handlers (S16 owns them); null unregisters. */
  applyShortcut(
    id: 'dictate' | 'pasteLast' | 'cycleLanguage',
    combo: KeyCombo | null,
  ): Result<void, 'in_use' | 'invalid' | 'permission'>;
  /** While a combo is being captured no shortcut may fire; afterwards they are registered again. */
  suspendShortcuts(): void;
  resumeShortcuts(): void;
  capabilities(): { keyUp: boolean; detectsConflicts: boolean };
  appInfo: { version: string; commit: string; os: 'windows' | 'mac' };
  openLogFolder(): void;
  /** The Models page (S20). Without it the page's channels answer `not_built`. */
  models?: Omit<ModelsDeps, 'emitProgress' | 'emitChanged'>;
  /** The History page (S22). `onChanged` fires after every add, delete, clear or limit change. */
  history?: Omit<HistoryIpcDeps, 'notifyChanged'> & { onChanged(cb: () => void): () => void };
}

export interface SettingsWindow {
  /** Shows the window (creating nothing twice) and optionally opens a page. */
  show(page?: SettingsPage): void;
  readonly window: BrowserWindow;
  dispose(): void;
}

export function createSettingsWindow(ctx: WindowContext, deps: SettingsWindowDeps): SettingsWindow {
  const win = createWindow(SETTINGS_KIND, ctx);
  const isOurs = (e: { senderFrame?: { url: string } | null }) => isOurSender(win.webContents, e.senderFrame?.url);
  let pending: SettingsPage | null = null;
  let capturing = false;
  let stopMeter: (() => void) | null = null;
  // The Microphone page holds a meter subscription; the meter itself pauses while the window is not in use.
  let wantMeter = false;
  let paused = false;
  const resetLevel = () => {
    if (!win.isDestroyed()) emit(win.webContents, settingsChannels.level, { peakDbfs: -Infinity });
  };
  /** Subscribes once; `meter.start` is idempotent and refuses during a dictation, so it is asked every time. */
  const armMeter = () => {
    if (win.isDestroyed()) return;
    stopMeter ??= deps.meter.onLevel((peakDbfs) => {
      if (!win.isDestroyed()) emit(win.webContents, settingsChannels.level, { peakDbfs });
    });
    deps.meter.start();
  };
  const disarmMeter = () => {
    if (stopMeter === null) return;
    stopMeter();
    stopMeter = null;
    deps.meter.stop();
    resetLevel();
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
      pendingPage: () => {
        const page = pending;
        pending = null;
        return page;
      },
      devices: () => deps.listDevices(),
      micPermission: () => deps.platform.permissions.status('microphone'),
      meterStart: () => {
        wantMeter = true;
        if (!paused) armMeter();
      },
      meterStop: () => {
        wantMeter = false;
        disarmMeter();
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
        if (!capturing) return;
        capturing = false;
        deps.resumeShortcuts();
      },
      set: async ({ id, combo }) => {
        const applied = deps.applyShortcut(id, combo);
        if (!applied.ok) return applied;
        const key = id === 'dictate' ? 'combo' : id;
        // A null dictate combo is not allowed by the schema; the store answers `invalid`.
        const saved = await deps.settings.update({ shortcut: { [key]: combo } });
        return saved.ok ? { ok: true as const, value: undefined } : { ok: false as const, error: 'invalid' as const };
      },
    }),
    registerModelsIpc(
      ipc,
      isOurs,
      deps.models === undefined
        ? {}
        : createModelsImpl({
            ...deps.models,
            emitProgress: (p) => {
              if (!win.isDestroyed()) emit(win.webContents, modelsChannels.progress, p);
            },
            emitChanged: () => {
              if (!win.isDestroyed()) emit(win.webContents, modelsChannels.changed, undefined);
            },
          }),
    ),
    registerHistoryIpc(
      ipc,
      isOurs,
      deps.history === undefined
        ? {}
        : createHistoryImpl({
            ...deps.history,
            notifyChanged: () => {
              if (!win.isDestroyed()) emit(win.webContents, historyChannels.changed, undefined);
            },
          }),
    ),
    registerAppIpc(ipc, isOurs, {
      info: () => deps.appInfo,
      openLogFolder: () => {
        deps.openLogFolder();
        return undefined;
      },
      openExternal: ({ link }) => openExternal(EXTERNAL_LINKS[link]),
    }),
  ];

  const stopChanges = deps.settings.onChange((s) => {
    if (win.isDestroyed()) return;
    emit(win.webContents, settingsChannels.changed, s);
    // The model in use may have changed (tray, Speech page): the Models page re-reads its list.
    emit(win.webContents, modelsChannels.changed, undefined);
  });

  const stopHistory = deps.history?.onChanged(() => {
    if (!win.isDestroyed()) emit(win.webContents, historyChannels.changed, undefined);
  });

  // Closing hides: the first close shows the still_running notice (S16's lifecycle), the window is reused.
  win.on('close', (e) => {
    if (!win.isDestroyed() && !quitting) {
      e.preventDefault();
      paused = true;
      endSession();
      win.hide();
    }
  });
  let quitting = false;
  // Quitting the app must not be held up by a window that only hides.
  const onBeforeQuit = () => {
    quitting = true;
  };
  app.on('before-quit', onBeforeQuit);

  // The microphone goes to a dictation and comes back: show an empty meter, then re-arm.
  const stopIdle = deps.meter.onIdle((idle) => {
    if (!idle) resetLevel();
    else if (wantMeter && !paused) armMeter();
  });
  const pause = () => {
    paused = true;
    disarmMeter();
  };
  const resume = () => {
    paused = false;
    if (wantMeter) armMeter();
  };
  win.on('minimize', pause);
  win.on('blur', pause);
  win.on('restore', resume);
  win.on('focus', resume);

  /** Capture and the meter must not outlive the window being on screen. */
  function endSession(): void {
    if (capturing) {
      capturing = false;
      deps.resumeShortcuts();
    }
    disarmMeter();
  }

  win.webContents.on('render-process-gone', () => {
    endSession();
    if (!win.isDestroyed()) win.webContents.reload();
  });

  return {
    window: win,
    show(page) {
      if (page !== undefined) {
        pending = page;
        if (!win.webContents.isLoading()) {
          pending = null;
          emit(win.webContents, settingsChannels.navigate, { page });
        }
      }
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    },
    dispose() {
      quitting = true;
      app.off('before-quit', onBeforeQuit);
      endSession();
      stopChanges();
      stopHistory?.();
      stopIdle();
      for (const r of regs) r.dispose();
      if (!win.isDestroyed()) win.destroy();
    },
  };
}
