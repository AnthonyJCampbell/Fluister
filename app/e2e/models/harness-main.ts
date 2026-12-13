// A main process for the Models page e2e: the real Settings window, IPC and security, with an in-memory settings
// store and the REAL createModelStore (download, hash check, rename, cleanup) running against a local HTTP server
// (test-support/http-server.ts) that serves real bytes, with the real Node file store, hasher and http adapter.
// Only what that server cannot produce is faked: a full disk (a file layer that throws FileError('disk_full')), a
// delete that fails, and the built-in model's files. Built by build-harness.mjs.
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { app, session } from 'electron';
import type { CatalogEntry } from '../../packages/core/src/contracts/catalog';
import { FileError, type FileStore } from '../../packages/core/src/contracts/ports';
import type { Settings } from '../../packages/core/src/contracts/settings';
import { createModelStore } from '../../packages/core/src/models/model-store';
import { isPathSupported } from '../../packages/engines/src/whisper/process';
import { defaultSettings } from '../../packages/core/src/settings/defaults';
import { applySettingsPatch } from '../../packages/core/src/settings/schema';
import { NodeFileStore } from '../../packages/desktop/src/main/adapters/fs';
import { NodeHasher } from '../../packages/desktop/src/main/adapters/hasher';
import { createHttp } from '../../packages/desktop/src/main/adapters/http';
import { installAppProtocol, registerAppScheme } from '../../packages/desktop/src/main/protocol';
import { hardenWebContents, installSessionSecurity } from '../../packages/desktop/src/main/security';
import { createSettingsWindow, registerSettingsWindow } from '../../packages/desktop/src/main/settings-window';
import { mayCaptureAudio } from '../../packages/desktop/src/main/windows';
import { startTestServer, type Route } from '../../test-support/http-server';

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
const FILE_SIZES: Record<string, number> = { tiny: 2 * MB, small: 4 * MB };
const bytesOf = (id: string, wrong: boolean): Buffer => Buffer.alloc(FILE_SIZES[id]!, wrong ? 'W' : id.charCodeAt(0));

type Mode = 'ok' | 'wrong' | 'error';
interface Serving {
  mode: Mode;
  /** The server sends at most this many bytes; the test raises it to steer progress. */
  allowed: number;
  waiters: (() => void)[];
}
const serving = new Map<string, Serving>(
  Object.keys(FILE_SIZES).map((id) => [id, { mode: 'ok', allowed: 0, waiters: [] }]),
);
const wake = (st: Serving): void => {
  for (const w of st.waiters.splice(0)) w();
};
const requested: string[] = [];

const modelsRoot = path.join(root, 'models');
/** Wraps the real file store so a test can make writes fail with a full disk or deletes fail with an I/O error. */
class SteerableFiles implements FileStore {
  /** A model id whose writes fail with a full disk. */
  diskFull: string | null = null;
  removeFails = false;
  constructor(private readonly inner: FileStore) {}
  read = (p: string) => this.inner.read(p);
  writeAtomic = (p: string, d: Uint8Array) => this.inner.writeAtomic(p, d);
  append = (p: string, d: Uint8Array) =>
    this.diskFull !== null && p.startsWith(`${this.diskFull}/`)
      ? Promise.reject(new FileError('disk_full'))
      : this.inner.append(p, d);
  size = (p: string) => this.inner.size(p);
  freeSpace = () => this.inner.freeSpace();
  remove = (p: string) => this.inner.remove(p);
  removeDir = (p: string) => (this.removeFails ? Promise.reject(new FileError('io')) : this.inner.removeDir(p));
  list = (d: string) => this.inner.list(d);
  rename = (a: string, b: string) => this.inner.rename(a, b);
}
const files = new SteerableFiles(new NodeFileStore(modelsRoot));

/** The built-in Parakeet ships with the app; here only its size is reported, the 640 MB are not on disk. */
const builtInFiles: FileStore = {
  read: () => Promise.resolve(null),
  writeAtomic: () => Promise.reject(new FileError('io')),
  append: () => Promise.reject(new FileError('io')),
  size: (p) => Promise.resolve(p === 'parakeet/parakeet.bin' ? 640 * MB : null),
  freeSpace: () => Promise.resolve(null),
  remove: () => Promise.resolve(),
  removeDir: () => Promise.resolve(),
  list: () => Promise.resolve([]),
  rename: () => Promise.resolve(),
};

const modelRoute =
  (id: string): Route =>
  async (_req, res) => {
    const st = serving.get(id)!;
    requested.push(id);
    if (st.mode === 'error') {
      res.writeHead(500).end();
      return;
    }
    const body = bytesOf(id, st.mode === 'wrong');
    res.writeHead(200, { 'content-length': body.length });
    res.flushHeaders();
    let closed = false;
    res.on('close', () => {
      closed = true;
      wake(st);
    });
    let sent = 0;
    while (sent < body.length && !closed) {
      if (sent >= st.allowed) {
        await new Promise<void>((resolve) => st.waiters.push(resolve));
        continue;
      }
      const end = Math.min(body.length, st.allowed, sent + 64 * 1024);
      await new Promise<void>((resolve) => res.write(body.subarray(sent, end), () => resolve()));
      sent = end;
    }
    res.end();
  };

const measured: Record<string, { rtf: number }> = { parakeet: { rtf: 0.12 }, small: { rtf: 0.9 } };
let activateFails = false;

let settings: Settings = structuredClone({
  ...defaultSettings,
  speech: { ...defaultSettings.speech, model: 'parakeet' },
});
const listeners = new Set<(s: Settings) => void>();

void app.whenReady().then(async () => {
  const server = await startTestServer({
    '/tiny.bin': modelRoute('tiny'),
    '/small.bin': modelRoute('small'),
  });
  app.on('will-quit', () => void server.close());
  const entry = (
    id: string,
    engine: 'whisper' | 'parakeet',
    name: string,
    size: number,
    large = false,
  ): CatalogEntry => ({
    id,
    engine,
    name,
    large,
    files: [
      {
        name: `${id}.bin`,
        url: `${server.url}/${id}.bin`,
        // The expected digest of the real bytes the server sends, computed here, never typed.
        sha256:
          FILE_SIZES[id] === undefined ? 'a'.repeat(64) : createHash('sha256').update(bytesOf(id, false)).digest('hex'),
        size,
      },
    ],
  });
  const catalog: CatalogEntry[] = [
    entry('parakeet', 'parakeet', 'Parakeet', 640 * MB),
    entry('tiny', 'whisper', 'Tiny', FILE_SIZES['tiny']!),
    entry('small', 'whisper', 'Small', FILE_SIZES['small']!),
    entry('large', 'whisper', 'Large', 1600 * MB, true),
  ];
  const store = createModelStore({
    catalog,
    files,
    builtIn: builtInFiles,
    http: createHttp({ allowLoopbackHttp: true }),
    hasher: new NodeHasher(),
  });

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
      // D33: a fake models folder decides whether Whisper can run.
      whisperSupported: isPathSupported(process.env['FLUISTER_MODELS_DIR'] ?? 'C:/Users/test/models'),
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
    /** Model ids the server has been asked for, in order. */
    requests: () => requested,
    /** What the server does for the next request of `id`: right bytes, wrong bytes (same size), or a 500. */
    setMode: (id: string, mode: Mode) => {
      serving.get(id)!.mode = mode;
    },
    /** Lets the server send up to `fraction` of the file; progress follows from the real stream. */
    progress: (id: string, fraction: number) => {
      const st = serving.get(id)!;
      st.allowed = Math.floor(FILE_SIZES[id]! * fraction);
      wake(st);
    },
    /** Lets the server send every byte. */
    finish: (id: string) => {
      const st = serving.get(id)!;
      st.allowed = FILE_SIZES[id]!;
      wake(st);
    },
    /** Files and folders left on disk for a model (parts of a failed or cancelled download count). */
    leftovers: (id: string): string[] => {
      try {
        return readdirSync(path.join(modelsRoot, id), { recursive: true }).map(String);
      } catch {
        return [];
      }
    },
    setDiskFull: (id: string | null) => {
      files.diskFull = id;
    },
    setRemoveError: (e: 'io' | null) => {
      files.removeFails = e !== null;
    },
    setActivateFails: (f: boolean) => {
      activateFails = f;
    },
  };
  Object.defineProperty(globalThis, '__settingsHarness', { value: harness, enumerable: false });
});
