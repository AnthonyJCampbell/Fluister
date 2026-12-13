// Fluister main process entry (SPEC §3.4, §4.11). Before ready: privileged scheme, sandbox, hardening, window kinds,
// test-mode paths, single-instance lock. After ready, in the order of §4.11: empty the audio folder → settings →
// engine self-test → shortcuts (all three inside createApp) → tray. The Welcome window is S19's.
// Normal runs get the real parts (lifecycle/real-app.ts); test mode (FLUISTER_TEST=1, never packaged) the fakes and
// the test hook (test-hook.ts).
import { homedir } from 'node:os';
import path from 'node:path';
import type { Language } from '@fluister/core/contracts/types';
import { createLogger, type FlushableLogger } from '@fluister/core/log/index';
import { app, type BrowserWindow, Menu, powerMonitor, safeStorage, session, shell } from 'electron';
import { createLogSink } from './adapters/log-sink';
import { SafeStorageCrypto } from './adapters/crypto';
import type { AppStatus, FluisterApp } from './app';
import { GALLERY_KIND, registerGalleryWindow } from './gallery-window';
import { purgeAudioFolder } from './lifecycle/audio-folder';
import { fluisterPaths } from './lifecycle/paths';
import { runQuit } from './lifecycle/quit';
import { startRealApp, type RunningApp } from './lifecycle/real-app';
import { createOverlay, registerOverlayWindow } from './overlay-window';
import { installAppProtocol, registerAppScheme } from './protocol';
import { registerRecorderWindow } from './recorder-window';
import { createSettingsWindow, registerSettingsWindow, type SettingsWindow } from './settings-window';
import { hardenWebContents, installSessionSecurity } from './security';
import { createSpeechHost, forkSpeechHost, speechHostWorkerPath } from './speech-host';
import { startTestApp, TEST_MODEL_ID } from './test-hook';
import { isTestMode, PROBE_WINDOW, SHELL_HOOK_KEY, testPaths, type ShellTestHook } from './test-mode';
import { createTray, type AppTray } from './tray/tray';
import { registerWelcomeWindow, showWelcomeIfFirstRun } from './welcome-window';
import {
  appliedWebPreferences,
  createWindow,
  listWindowKinds,
  mayCaptureAudio,
  registerWindowKind,
  type WindowContext,
} from './windows';

const APP_USER_MODEL_ID = 'com.fluister.desktop'; // SPEC §3.6: never change

const testMode = isTestMode(process.env, app.isPackaged);
let testRoot: string | null = null;

// Before ready: privileged scheme, sandbox for every renderer, hardening for every webContents ever created.
registerAppScheme();
app.enableSandbox();
app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));

// S10: the dev-only UI gallery (the registry refuses to create it when packaged).
if (!app.isPackaged) registerGalleryWindow();
registerOverlayWindow();
registerRecorderWindow();
registerSettingsWindow();
registerWelcomeWindow();

let refused = false;
if (testMode) {
  const paths = testPaths(process.env);
  if ('error' in paths) {
    // Fixed text only (SPEC §2.1). Never fall back to the real user folders.
    process.stderr.write(`Fluister test mode refused to start: ${paths.error}\n`);
    refused = true;
    app.exit(2);
  } else {
    testRoot = paths.root;
    app.setPath('userData', paths.userData);
    app.setPath('sessionData', paths.sessionData);
    app.setPath('logs', paths.logs);
    app.setPath('temp', paths.temp);
    app.setPath('crashDumps', paths.crashDumps);
    registerWindowKind(PROBE_WINDOW);
  }
}

let secondInstances = 0;

if (refused) {
  // app.exit() above ends the process; nothing else may start.
} else if (!app.requestSingleInstanceLock()) {
  // SPEC §3.6: a second launch hands over to the first (which opens Settings) and exits.
  app.quit();
} else {
  app.setAppUserModelId(APP_USER_MODEL_ID);
  // A tray app keeps running when its windows close (SPEC §4.11).
  app.on('window-all-closed', () => undefined);
  app.on('second-instance', () => {
    secondInstances += 1;
    openSettings('general');
  });
  app.whenReady().then(start, () => app.exit(1));
}

interface Running {
  app: FluisterApp;
  /** The real parts of the Settings window; test mode has none (the window is then not opened). */
  settingsDeps?: RunningApp['settingsDeps'];
  installedModels(): Promise<{ id: string; name: string }[]>;
  closeMicrophone(): void;
  dispose(): Promise<void>;
}

let tray: AppTray | null = null;
let running: Running | null = null;
let logger: FlushableLogger | null = null;
let installed: { id: string; name: string }[] = [];

let settingsWindow: SettingsWindow | null = null;
let windowContext: WindowContext | null = null;

/** Opens the Settings window (SPEC §5.4), created on first use, on the given page. */
function openSettings(page: 'models' | 'general' | 'history'): void {
  const deps = running?.settingsDeps;
  if (deps === undefined || windowContext === null) return;
  settingsWindow ??= createSettingsWindow(windowContext, {
    ...deps,
    appInfo: { version: app.getVersion(), commit: 'unknown', os: 'windows' },
    openLogFolder: () => void shell.openPath(app.getPath('logs')),
  });
  settingsWindow.show(page === 'models' ? 'speech' : page);
}

function onStatus(_status: AppStatus): void {
  tray?.refresh();
}

async function start(): Promise<void> {
  Menu.setApplicationMenu(null);
  const appRoot = app.getAppPath();
  const ctx: WindowContext = {
    isPackaged: app.isPackaged,
    testMode,
    preloadDir: path.join(appRoot, 'dist', 'preload'),
  };
  windowContext = ctx;
  installAppProtocol(session.defaultSession, path.join(appRoot, 'dist', 'renderer'));
  installSessionSecurity(session.defaultSession, { isPackaged: app.isPackaged, mayCaptureAudio });

  const log = createLogger({ sink: createLogSink(app.getPath('logs')), homeDir: homedir() });
  logger = log;
  log.event('app_start', {
    version: app.getVersion(),
    commit: null, // the build does not stamp a commit yet (S21 / About)
    os: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
    testHook: testMode,
  });
  installQuit();

  const paths = fluisterPaths({
    userData: app.getPath('userData'),
    resourcesPath: process.resourcesPath,
    isPackaged: app.isPackaged,
    env: process.env,
    homeDir: homedir(),
    testRoot,
  });
  await purgeAudioFolder(paths.audioDir);

  if (!app.isPackaged && process.env['FLUISTER_GALLERY'] === '1') createWindow(GALLERY_KIND, ctx).show();

  try {
    running = testMode
      ? await startInTestMode(ctx, log, paths.userDataV2)
      : await startRealApp({
          ctx,
          paths,
          logger: log,
          onStatus,
          openSettings,
        });
  } catch (err) {
    log.error('startup_failed', err);
    process.stderr.write('Fluister failed to start\n'); // fixed text only (rule §2.1)
  }
  installed = (await running?.installedModels().catch(() => [])) ?? [];

  tray = createTray({
    assetsDir: path.join(appRoot, 'assets'),
    model: () => ({
      status: running?.app.status() ?? 'error',
      hasLastDictation: (running?.app.machine.lastDictation() ?? null) !== null,
      language: running?.app.language() ?? 'en',
      models: installed,
      modelId: running?.app.modelId() ?? '',
    }),
    actions: {
      openSettings: () => openSettings('general'),
      openHistory: () => openSettings('history'),
      copyLast: () => void running?.app.copyLast(),
      setLanguage: (l: Language) => void running?.app.setLanguage(l).then(() => tray?.refresh()),
      setModel: (id) => void running?.app.setModel(id).then(() => tray?.refresh()),
      openLogFolder: () => void shell.openPath(app.getPath('logs')),
      quit: () => app.quit(),
    },
  });

  // SPEC §4.11: the Welcome window comes last, and only while the first run is not done.
  const deps = running?.settingsDeps;
  if (deps !== undefined) {
    showWelcomeIfFirstRun(ctx, {
      settings: deps.settings,
      platform: deps.platform,
      applyShortcut: (id, combo) => deps.applyShortcut(id, combo),
      suspendShortcuts: deps.suspendShortcuts,
      resumeShortcuts: deps.resumeShortcuts,
      capabilities: deps.capabilities,
    });
  }

  powerMonitor.on('suspend', () => running?.app.power('suspend'));
  powerMonitor.on('resume', () => running?.app.power('resume'));
  powerMonitor.on('lock-screen', () => running?.app.power('lock-screen'));
  powerMonitor.on('unlock-screen', () => running?.app.power('unlock-screen'));

  if (testMode) exposeShellHook(ctx);
}

/** Test mode (§3.4): the fakes, the real file stores in the test root, and the hook. */
async function startInTestMode(ctx: WindowContext, log: FlushableLogger, userDataV2: string): Promise<Running> {
  // FLUISTER_TEST_SPEECH_HOST=1 also starts the real speech host (no model), so lifecycle.e2e can see it killed on quit.
  let hostProcess: ReturnType<typeof forkSpeechHost> | null = null;
  const host =
    process.env['FLUISTER_TEST_SPEECH_HOST'] === '1'
      ? createSpeechHost({
          workerPath: speechHostWorkerPath(app.getAppPath()),
          logger: log,
          spawn: () => (hostProcess = forkSpeechHost({ workerPath: speechHostWorkerPath(app.getAppPath()) })),
        })
      : null;
  host?.start();
  let overlay: ReturnType<typeof createOverlay> | null = null;
  let quitHangs = false;
  const { app: fluister } = await startTestApp({
    logger: log,
    userDataV2,
    crypto: new SafeStorageCrypto(safeStorage),
    env: process.env,
    createOverlay: () => (overlay = createOverlay(ctx, { position: () => 'bottomCenter' })),
    onStatus,
    trayItems: () =>
      (tray?.items() ?? []).flatMap((i) =>
        i.type === 'separator' ? [] : [{ id: i.id, label: i.label ?? '', enabled: i.enabled !== false }],
      ),
    secondInstances: () => secondInstances,
    speechHostPid: () => hostProcess?.pid ?? null,
    hangQuit() {
      // Both ways quit can stick: the clean-up never resolves, and app.quit() never ends the process.
      quitHangs = true;
      app.on('will-quit', (event) => event.preventDefault());
    },
  });
  return {
    app: fluister,
    installedModels: async () =>
      process.env['FLUISTER_TEST_NO_MODEL'] === '1' ? [] : [{ id: TEST_MODEL_ID, name: 'Parakeet TDT 0.6B v3' }],
    closeMicrophone: () => undefined, // the fake recorder has no window
    async dispose() {
      if (quitHangs) await new Promise<never>(() => undefined);
      host?.stop();
      overlay?.dispose();
    },
  };
}

/** §4.11 quit: abort any dictation (its audio goes with it), unregister shortcuts, kill the engine, flush logs. */
function installQuit(): void {
  let phase: 'running' | 'quitting' | 'done' = 'running';
  app.on('before-quit', (event) => {
    if (phase === 'done') return;
    event.preventDefault();
    if (phase === 'quitting') return;
    phase = 'quitting';
    const removeTray = (): void => {
      tray?.destroy();
      tray = null;
    };
    runQuit({
      closeMicrophone: () => running?.closeMicrophone(),
      async work() {
        await running?.app.quit();
        await running?.dispose();
        await logger?.flush();
      },
      finish() {
        removeTray();
        phase = 'done';
        app.quit();
      },
      exit() {
        removeTray();
        app.exit(0);
      },
      onError: (err) => logger?.error('internal', err),
    });
  });
}

function exposeShellHook(ctx: WindowContext): void {
  const hook: ShellTestHook = {
    windowKinds: () => listWindowKinds(ctx),
    openWindow: (kind) =>
      new Promise((resolve, reject) => {
        let win: BrowserWindow;
        try {
          win = createWindow(kind, ctx);
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
          return;
        }
        win.webContents.once('did-finish-load', () =>
          resolve({ id: win.webContents.id, url: win.webContents.getURL() }),
        );
        win.webContents.once('did-fail-load', (_e, code) =>
          reject(new Error(`window '${kind}' failed to load (${code})`)),
        );
      }),
    webPreferences: (contentsId) => {
      const prefs = appliedWebPreferences(contentsId);
      return prefs ? { ...prefs } : null;
    },
    trayState: () => ({ alive: tray?.alive() ?? false, imageEmpty: tray?.image().isEmpty() ?? true }),
    trayItems: () => (tray?.items() ?? []).flatMap((i) => (i.type === 'separator' ? [] : [i.label ?? ''])),
    clickTrayItem: (label) => {
      const find = (items: ReturnType<AppTray['items']>): (() => void) | undefined => {
        for (const i of items) {
          if (i.label === label && i.click !== undefined) return i.click;
          const inner = i.submenu === undefined ? undefined : find(i.submenu);
          if (inner !== undefined) return inner;
        }
        return undefined;
      };
      find(tray?.items() ?? [])?.();
    },
  };
  Object.defineProperty(globalThis, SHELL_HOOK_KEY, { value: hook, enumerable: false });
}
