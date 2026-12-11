// Fluister main process entry. S2: the shell (security baseline, protocol, single instance, placeholder tray).
// S16 replaces the body with createApp(deps) from app.ts (SPEC §3.4) and the real tray (§5.3).
import path from 'node:path';
import { app, type BrowserWindow, Menu, type NativeImage, nativeImage, session, Tray } from 'electron';
import { GALLERY_KIND, registerGalleryWindow } from './gallery-window';
import { installAppProtocol, registerAppScheme } from './protocol';
import { hardenWebContents, installSessionSecurity } from './security';
import { startTestApp } from './test-hook';
import { isTestMode, PROBE_WINDOW, SHELL_HOOK_KEY, testPaths, type ShellTestHook } from './test-mode';
import {
  appliedWebPreferences,
  createWindow,
  listWindowKinds,
  mayCaptureAudio,
  registerWindowKind,
  type WindowContext,
} from './windows';

const APP_USER_MODEL_ID = 'com.fluister.desktop'; // SPEC §3.6: never change
const TRAY_TOOLTIP = 'Fluister';
const TRAY_QUIT = 'Quit Fluister';

const testMode = isTestMode(process.env, app.isPackaged);

// Before ready: privileged scheme, sandbox for every renderer, hardening for every webContents ever created.
registerAppScheme();
app.enableSandbox();
app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));

// S10: the dev-only UI gallery (the registry refuses to create it when packaged).
if (!app.isPackaged) registerGalleryWindow();

let refused = false;
if (testMode) {
  const paths = testPaths(process.env);
  if ('error' in paths) {
    // Fixed text only (SPEC §2.1). Never fall back to the real user folders.
    process.stderr.write(`Fluister test mode refused to start: ${paths.error}\n`);
    refused = true;
    app.exit(2);
  } else {
    app.setPath('userData', paths.userData);
    app.setPath('sessionData', paths.sessionData);
    app.setPath('logs', paths.logs);
    app.setPath('temp', paths.temp);
    app.setPath('crashDumps', paths.crashDumps);
    registerWindowKind(PROBE_WINDOW);
  }
}

if (refused) {
  // app.exit() above ends the process; nothing else may start.
} else if (!app.requestSingleInstanceLock()) {
  // SPEC §3.6: a second launch opens Settings (S16/S18) and exits.
  app.quit();
} else {
  app.setAppUserModelId(APP_USER_MODEL_ID);
  // A tray app keeps running when its windows close (SPEC §4.11).
  app.on('window-all-closed', () => undefined);
  app.whenReady().then(start, () => app.exit(1));
}

let tray: Tray | null = null;

function start(): void {
  Menu.setApplicationMenu(null);
  const appRoot = app.getAppPath();
  const ctx: WindowContext = {
    isPackaged: app.isPackaged,
    testMode,
    preloadDir: path.join(appRoot, 'dist', 'preload'),
  };
  installAppProtocol(session.defaultSession, path.join(appRoot, 'dist', 'renderer'));
  installSessionSecurity(session.defaultSession, { isPackaged: app.isPackaged, mayCaptureAudio });

  const menuTemplate = [{ label: TRAY_QUIT, click: () => app.quit() }];
  const trayImage = nativeImage.createFromPath(path.join(appRoot, 'assets', 'tray', 'placeholder.png'));
  tray = new Tray(trayImage);
  tray.setToolTip(TRAY_TOOLTIP);
  tray.setContextMenu(Menu.buildFromTemplate(menuTemplate));
  app.on('before-quit', () => {
    tray?.destroy();
    tray = null;
  });

  if (!app.isPackaged && process.env['FLUISTER_GALLERY'] === '1') createWindow(GALLERY_KIND, ctx).show();

  if (testMode) {
    exposeShellHook(ctx, menuTemplate, trayImage);
    // S16a: the dictation flow on fakes with the test hook (§3.4). S16 starts createApp with real parts outside tests.
    startTestApp({ logsDir: app.getPath('logs') }).catch(() => {
      process.stderr.write('Fluister test app failed to start\n'); // fixed text only (rule §2.1)
    });
  }
}

function exposeShellHook(
  ctx: WindowContext,
  menuTemplate: { label: string; click: () => void }[],
  trayImage: NativeImage,
): void {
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
    trayState: () => ({ alive: tray !== null && !tray.isDestroyed(), imageEmpty: trayImage.isEmpty() }),
    trayItems: () => menuTemplate.map((item) => item.label),
    clickTrayItem: (label) => menuTemplate.find((item) => item.label === label)?.click(),
  };
  Object.defineProperty(globalThis, SHELL_HOOK_KEY, { value: hook, enumerable: false });
}
