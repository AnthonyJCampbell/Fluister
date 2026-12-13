// A main process for the settings e2e tests: the real window, IPC and security, with an in-memory settings store and
// fake shortcut, microphone and permission parts. main.ts is S16's; the harness stands in for its wiring.
// Built by build-harness.mjs; never part of the app.
import path from 'node:path';
import { app, session } from 'electron';
import type { HistoryEntry } from '../../packages/core/src/contracts/history';
import type { Settings } from '../../packages/core/src/contracts/settings';
import type { KeyCombo } from '../../packages/core/src/contracts/types';
import { defaultSettings } from '../../packages/core/src/settings/defaults';
import { applySettingsPatch } from '../../packages/core/src/settings/schema';
import { installAppProtocol, registerAppScheme } from '../../packages/desktop/src/main/protocol';
import { hardenWebContents, installSessionSecurity } from '../../packages/desktop/src/main/security';
import {
  createSettingsWindow,
  registerSettingsWindow,
  type SettingsWindow,
} from '../../packages/desktop/src/main/settings-window';
import { mayCaptureAudio } from '../../packages/desktop/src/main/windows';
import type { SettingsPage } from '../../packages/desktop/src/shared/ipc/settings';

const root = process.env['FLUISTER_SETTINGS_ROOT']!;
const dist = process.env['FLUISTER_SETTINGS_DIST']!;
app.setPath('userData', path.join(root, 'userData'));
app.setPath('sessionData', path.join(root, 'sessionData'));

registerAppScheme();
app.enableSandbox();
app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));
registerSettingsWindow();
app.on('window-all-closed', () => undefined);

let settings: Settings = structuredClone(defaultSettings);
const listeners = new Set<(s: Settings) => void>();
let permission: 'granted' | 'denied' = 'granted';
let devices = [
  { id: 'mic-1', label: 'Test microphone' },
  { id: 'mic-2', label: 'Second microphone' },
];
let startupEnabled = false;
let startupFails = false;
let applyResult: 'ok' | 'in_use' | 'invalid' = 'ok';
const log = {
  /** 'suspend' | 'resume' | 'apply:<id>:<combo>' | 'meter:start' | 'meter:stop' | 'logfolder' | 'external:<url>' */
  events: [] as string[],
};
let meterListener: ((db: number) => void) | null = null;
let idleListener: ((idle: boolean) => void) | null = null;
const historyListeners = new Set<() => void>();
let historyEntries: HistoryEntry[] = [];
const historyAvailable = true;
const historyLimit = 100;
const announceHistory = () => {
  for (const l of historyListeners) l();
};
let win: SettingsWindow;

void app.whenReady().then(() => {
  installAppProtocol(session.defaultSession, path.join(dist, 'renderer'));
  installSessionSecurity(session.defaultSession, { isPackaged: false, mayCaptureAudio });
  const ctx = { isPackaged: false, testMode: true, preloadDir: path.join(dist, 'preload') };
  win = createSettingsWindow(ctx, {
    settings: {
      load: () => Promise.reject(new Error('not used')),
      get: () => settings,
      update: (patch) => {
        const next = applySettingsPatch(settings, patch);
        if (next === null) return Promise.resolve({ ok: false as const, error: 'invalid' as const });
        settings = next;
        for (const l of listeners) l(settings);
        return Promise.resolve({ ok: true as const, value: settings });
      },
      onChange: (cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    },
    platform: {
      permissions: {
        status: () => Promise.resolve(permission),
        request: () => Promise.resolve(permission),
        openSettings: () => undefined,
      },
      startup: {
        get: () => Promise.resolve(startupEnabled),
        set: (enabled) => {
          if (startupFails) return Promise.resolve({ ok: false as const, error: 'failed' as const });
          startupEnabled = enabled;
          log.events.push(`startup:${enabled}`);
          return Promise.resolve({ ok: true as const, value: undefined });
        },
      },
    },
    listDevices: () => Promise.resolve(devices),
    meter: {
      start: () => log.events.push('meter:start'),
      stop: () => log.events.push('meter:stop'),
      onIdle: (cb) => {
        idleListener = cb;
        return () => {
          idleListener = null;
        };
      },
      onLevel: (cb) => {
        meterListener = cb;
        return () => {
          meterListener = null;
        };
      },
    },
    applyShortcut: (id, combo: KeyCombo | null) => {
      log.events.push(`apply:${id}:${combo === null ? 'null' : [...combo.mods, combo.key].join('+')}`);
      return applyResult === 'ok'
        ? { ok: true as const, value: undefined }
        : { ok: false as const, error: applyResult };
    },
    suspendShortcuts: () => log.events.push('suspend'),
    resumeShortcuts: () => log.events.push('resume'),
    capabilities: () => ({ keyUp: true, detectsConflicts: true }),
    appInfo: { version: '2.0.0-test', commit: 'abc1234', os: 'windows' },
    openLogFolder: () => log.events.push('logfolder'),
    history: {
      store: {
        load: () => Promise.resolve(),
        available: () => historyAvailable,
        list: () => historyEntries,
        add: (entry) => {
          historyEntries = [entry, ...historyEntries];
          announceHistory();
          return Promise.resolve({ ok: true as const, value: undefined });
        },
        remove: (id) => {
          historyEntries = historyEntries.filter((e) => e.id !== id);
          announceHistory();
          return Promise.resolve({ ok: true as const, value: undefined });
        },
        clear: () => {
          historyEntries = [];
          announceHistory();
          return Promise.resolve({ ok: true as const, value: undefined });
        },
        setLimit: () => Promise.resolve({ ok: true as const, value: undefined }),
      },
      limit: () => historyLimit,
      copyText: () => Promise.resolve({ ok: true as const, value: undefined }),
      onChanged: (cb) => {
        historyListeners.add(cb);
        return () => historyListeners.delete(cb);
      },
    },
  });
  win.show();

  const harness = {
    settings: () => settings,
    events: () => log.events,
    show: (page?: SettingsPage) => win.show(page),
    setPermission: (p: 'granted' | 'denied') => {
      permission = p;
    },
    setDevices: (d: { id: string; label: string }[]) => {
      devices = d;
    },
    setApplyResult: (r: 'ok' | 'in_use' | 'invalid') => {
      applyResult = r;
    },
    setStartupFails: (f: boolean) => {
      startupFails = f;
    },
    setModel: (id: string) => {
      settings = structuredClone({ ...settings, speech: { ...settings.speech, model: id } });
      for (const l of listeners) l(settings);
    },
    setIdle: (idle: boolean) => idleListener?.(idle),
    minimize: () => win.window.minimize(),
    restore: () => win.window.restore(),
    level: (db: number) => meterListener?.(db),
    addHistory: (entry: HistoryEntry) => {
      historyEntries = [entry, ...historyEntries];
      announceHistory();
    },
  };
  Object.defineProperty(globalThis, '__settingsHarness', { value: harness, enumerable: false });
});
