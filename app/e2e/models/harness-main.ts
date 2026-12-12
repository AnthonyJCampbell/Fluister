// A main process for the Models page e2e: the real Settings window, IPC and security, with an in-memory settings
// store and a fake model store whose downloads the test steers step by step. Built by build-harness.mjs.
import path from 'node:path';
import { app, session } from 'electron';
import type { CatalogEntry } from '../../packages/core/src/contracts/catalog';
import type { InstalledModel } from '../../packages/core/src/contracts/engine';
import type { Settings } from '../../packages/core/src/contracts/settings';
import type { DownloadError, ModelStore } from '../../packages/core/src/contracts/stores';
import { defaultSettings } from '../../packages/core/src/settings/defaults';
import { applySettingsPatch } from '../../packages/core/src/settings/schema';
import { installAppProtocol, registerAppScheme } from '../../packages/desktop/src/main/protocol';
import { hardenWebContents, installSessionSecurity } from '../../packages/desktop/src/main/security';
import { createSettingsWindow, registerSettingsWindow } from '../../packages/desktop/src/main/settings-window';
import { mayCaptureAudio } from '../../packages/desktop/src/main/windows';

const root = process.env['FLUISTER_SETTINGS_ROOT']!;
const dist = process.env['FLUISTER_SETTINGS_DIST']!;
app.setPath('userData', path.join(root, 'userData'));
app.setPath('sessionData', path.join(root, 'sessionData'));

registerAppScheme();
app.enableSandbox();
app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));
registerSettingsWindow();
app.on('window-all-closed', () => undefined);

const MB = 1024 * 1024;
const entry = (id: string, engine: 'whisper' | 'parakeet', name: string, mb: number, large = false): CatalogEntry => ({
  id,
  engine,
  name,
  large,
  files: [{ name: `${id}.bin`, url: 'https://example.invalid/x', sha256: 'a'.repeat(64), size: mb * MB }],
});
const catalog: CatalogEntry[] = [
  entry('parakeet', 'parakeet', 'Parakeet', 640),
  entry('tiny', 'whisper', 'Tiny', 30),
  entry('small', 'whisper', 'Small', 181),
  entry('large', 'whisper', 'Large', 1600, true),
];
const installed = new Map<string, InstalledModel>([
  ['parakeet', { id: 'parakeet', engine: 'parakeet', files: ['parakeet/parakeet.bin'], builtIn: true }],
]);
const measured: Record<string, { rtf: number }> = { parakeet: { rtf: 0.12 }, small: { rtf: 0.9 } };

type Settle = { ok: true } | { ok: false; error: DownloadError };
/** A download waits here until the test finishes it, fails it or cancels it. */
const pending = new Map<string, { settle(r: Settle): void; report(f: number): void }>();
const downloads: string[] = [];
let removeError: 'io' | null = null;
let activateFails = false;

const store: ModelStore = {
  catalog: () => catalog,
  installed: () => Promise.resolve([...installed.values()]),
  isInstalled: (id) => Promise.resolve(installed.has(id)),
  download(id, opts) {
    downloads.push(id);
    return new Promise((resolve) => {
      const settle = (r: Settle) => {
        pending.delete(id);
        if (!r.ok) return resolve(r);
        const m: InstalledModel = { id, engine: 'whisper', files: [`${id}/x`], builtIn: false };
        installed.set(id, m);
        resolve({ ok: true, value: m });
      };
      pending.set(id, { settle, report: opts.onProgress });
      opts.signal.addEventListener('abort', () => settle({ ok: false, error: 'cancelled' }));
    });
  },
  remove(id) {
    const m = installed.get(id);
    if (!m) return Promise.resolve({ ok: false, error: 'not_installed' });
    if (m.builtIn) return Promise.resolve({ ok: false, error: 'built_in' });
    if (removeError) return Promise.resolve({ ok: false, error: removeError });
    installed.delete(id);
    return Promise.resolve({ ok: true, value: undefined });
  },
};

let settings: Settings = structuredClone({
  ...defaultSettings,
  speech: { ...defaultSettings.speech, model: 'parakeet' },
});
const listeners = new Set<(s: Settings) => void>();

void app.whenReady().then(() => {
  installAppProtocol(session.defaultSession, path.join(dist, 'renderer'));
  installSessionSecurity(session.defaultSession, { isPackaged: false, mayCaptureAudio });
  const ctx = { isPackaged: false, testMode: true, preloadDir: path.join(dist, 'preload') };
  const win = createSettingsWindow(ctx, {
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
        status: () => Promise.resolve('granted' as const),
        request: () => Promise.resolve('granted' as const),
        openSettings: () => undefined,
      },
      startup: {
        get: () => Promise.resolve(false),
        set: () => Promise.resolve({ ok: true as const, value: undefined }),
      },
    },
    listDevices: () => Promise.resolve([]),
    meter: {
      start: () => undefined,
      stop: () => undefined,
      onIdle: () => () => undefined,
      onLevel: () => () => undefined,
    },
    applyShortcut: () => ({ ok: true as const, value: undefined }),
    suspendShortcuts: () => undefined,
    resumeShortcuts: () => undefined,
    capabilities: () => ({ keyUp: true, detectsConflicts: true }),
    appInfo: { version: '2.0.0-test', commit: 'abc1234', os: 'windows' },
    openLogFolder: () => undefined,
    models: {
      store,
      activeId: () => settings.speech.model,
      defaultId: 'parakeet',
      measured: () => measured,
      activate: (id) => {
        if (activateFails) return Promise.resolve({ ok: false as const, error: 'engine_failed' as const });
        settings = structuredClone({ ...settings, speech: { ...settings.speech, model: id } });
        for (const l of listeners) l(settings);
        return Promise.resolve({ ok: true as const });
      },
    },
  });
  win.show('models');

  const harness = {
    settings: () => settings,
    downloads: () => downloads,
    progress: (id: string, fraction: number) => pending.get(id)?.report(fraction),
    finish: (id: string) => pending.get(id)?.settle({ ok: true }),
    fail: (id: string, error: DownloadError) => pending.get(id)?.settle({ ok: false, error }),
    setRemoveError: (e: 'io' | null) => {
      removeError = e;
    },
    setActivateFails: (f: boolean) => {
      activateFails = f;
    },
  };
  Object.defineProperty(globalThis, '__settingsHarness', { value: harness, enumerable: false });
});
