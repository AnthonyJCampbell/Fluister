// A main process for the overlay e2e tests and the manual demo: the real shell pieces plus the overlay, fed by the
// test (a fake state stream). main.ts is S16's, so the overlay is not wired into the app yet.
// Built by build-harness.mjs; never part of the app.
import path from 'node:path';
import { app, screen, session, type BrowserWindow } from 'electron';
import { createOverlay, registerOverlayWindow, type Overlay } from '../../packages/desktop/src/main/overlay-window';
import { installAppProtocol, registerAppScheme } from '../../packages/desktop/src/main/protocol';
import { hardenWebContents, installSessionSecurity } from '../../packages/desktop/src/main/security';
import { PROBE_WINDOW } from '../../packages/desktop/src/main/test-mode';
import { createWindow, mayCaptureAudio, registerWindowKind } from '../../packages/desktop/src/main/windows';
import type { OverlayRequest } from '../../packages/desktop/src/overlay/model';
import type { Settings } from '../../packages/core/src/contracts/settings';

const root = process.env['FLUISTER_OVERLAY_ROOT']!;
const dist = process.env['FLUISTER_OVERLAY_DIST']!;
app.setPath('userData', path.join(root, 'userData'));
app.setPath('sessionData', path.join(root, 'sessionData'));

registerAppScheme();
app.enableSandbox();
app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));
registerOverlayWindow();
registerWindowKind(PROBE_WINDOW);
app.on('window-all-closed', () => undefined);

let overlay: Overlay;
let target: BrowserWindow | null = null;
let position: Settings['overlay']['position'] = 'bottomCenter';

const DEMO: [OverlayRequest, number | null][] = [
  [{ kind: 'recording', elapsedMs: 0, language: 'en' }, null],
  [{ kind: 'writing', percent: 40 }, null],
  [{ kind: 'message', code: 'silence_stop' }, null],
  [{ kind: 'message', code: 'done' }, 1500],
  [{ kind: 'message', code: 'copied' }, 6000],
  [{ kind: 'message', code: 'no_speech' }, 6000],
];

void app.whenReady().then(() => {
  installAppProtocol(session.defaultSession, path.join(dist, 'renderer'));
  installSessionSecurity(session.defaultSession, { isPackaged: false, mayCaptureAudio });
  const ctx = { isPackaged: false, testMode: true, preloadDir: path.join(dist, 'preload') };
  overlay = createOverlay(ctx, { position: () => position });

  const harness = {
    begin: () => overlay.begin(),
    show: (view: OverlayRequest, showMs: number | null = null) => overlay.show(view, showMs),
    idle: () => overlay.idle(),
    level: (db: number) => overlay.level(db),
    setPosition: (next: Settings['overlay']['position']) => {
      position = next;
    },
    /** An ordinary window that has the focus, as the user's editor would. */
    openTarget: () =>
      new Promise<void>((resolve) => {
        target = createWindow(PROBE_WINDOW.kind, ctx);
        target.webContents.once('did-finish-load', () => {
          target!.show();
          target!.focus();
          resolve();
        });
      }),
    state: () => {
      const win = overlay.window;
      const bounds = win.getBounds();
      return {
        visible: win.isVisible(),
        focused: win.isFocused(),
        focusable: win.isFocusable(),
        alwaysOnTop: win.isAlwaysOnTop(),
        bounds,
        workArea: screen.getDisplayMatching(bounds).workArea,
        targetFocused: target?.isFocused() ?? false,
      };
    },
  };
  Object.defineProperty(globalThis, '__overlayHarness', { value: harness, enumerable: false });

  // FLUISTER_OVERLAY_DEMO: cycles through the states for the manual check (docs/v2/manual-checks/S17.md).
  if (process.env['FLUISTER_OVERLAY_DEMO'] !== undefined) {
    position = process.env['FLUISTER_OVERLAY_DEMO'] === 'nearPointer' ? 'nearPointer' : 'bottomCenter';
    let step = 0;
    setInterval(() => overlay.level(-60 + Math.random() * 55), 100);
    const next = () => {
      const [view, showMs] = DEMO[step++ % DEMO.length]!;
      if (view.kind === 'recording') overlay.begin();
      if (view.kind === 'message' && view.code !== 'silence_stop') overlay.idle();
      overlay.show(view, showMs);
    };
    next();
    setInterval(next, 4000);
  }
});
