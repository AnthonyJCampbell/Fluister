// The overlay window (SPEC §5.2): one hidden, click-through, never-focused window that is reused for every status.
// S16 calls registerOverlayWindow() before ready, createOverlay() after it, and maps the state machine's effects to
// begin(), show(), idle() and level().
import type { Clock } from '@fluister/core/contracts/ports';
import type { Settings } from '@fluister/core/contracts/settings';
import { screen, type BrowserWindow } from 'electron';
import { placeOverlay, sizeFor } from '../overlay/layout';
import { createOverlayModel, type OverlayRequest } from '../overlay/model';
import { overlayChannels, type OverlayView } from '../shared/ipc/overlay';
import { registerOverlayIpc } from './ipc/overlay';
import { emit } from './ipc/register';
import { createWindow, isOurSender, registerWindowKind, type WindowContext } from './windows';

export const OVERLAY_KIND = 'overlay';

export function registerOverlayWindow(): void {
  registerWindowKind({
    kind: OVERLAY_KIND,
    page: 'overlay',
    preload: 'overlay',
    // The hidden page keeps painting, so showing it never flashes the previous status.
    backgroundThrottling: false,
    options: {
      width: 260,
      height: 52,
      frame: false,
      transparent: true,
      hasShadow: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      type: 'toolbar',
      title: 'Fluister status',
    },
  });
}

export interface OverlayDeps {
  /** The `overlay.position` setting, read each time the pill is placed. */
  position(): Settings['overlay']['position'];
  clock?: Clock;
}

export interface Overlay {
  /** Call when the machine enters recording (`state`), before the microphone opens. */
  begin(): void;
  /** `showMs` applies to messages (the effect's `showMs`): null keeps it until the next change. */
  show(view: OverlayRequest, showMs?: number | null): void;
  /** Call when the machine enters idle. */
  idle(): void;
  /** Waveform input while recording. */
  level(peakDbfs: number): void;
  dispose(): void;
  window: BrowserWindow;
}

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout(fn, ms) {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
};

export function createOverlay(ctx: WindowContext, deps: OverlayDeps): Overlay {
  const win = createWindow(OVERLAY_KIND, ctx);
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, 'screen-saver');

  /** Where the pointer was when this dictation started (§5.2): the pill stays on that display. */
  let anchor = screen.getCursorScreenPoint();
  let shown: OverlayView['kind'] = 'hidden';
  /** From the start of a dictation until the tick after idle: its messages stay where its recording was. */
  let inDictation = false;
  let dictation = 0;

  function startDictation(): void {
    anchor = screen.getCursorScreenPoint();
    inDictation = true;
    dictation += 1;
  }

  function place(view: OverlayView): boolean {
    const position = deps.position();
    if (view.kind === 'hidden' || position === 'off') return false;
    const { workArea } = screen.getDisplayNearestPoint(anchor);
    const bounds = placeOverlay(position, anchor, workArea, sizeFor(view));
    win.setBounds(bounds);
    // Windows scales the first move between displays of different DPI by the old factor; the second one is right.
    win.setBounds(bounds);
    return true;
  }

  const model = createOverlayModel(deps.clock ?? realClock, (view) => {
    if (win.isDestroyed()) return;
    // A recording nobody announced with begin() starts a dictation; a message outside one is on its own.
    if (!inDictation) {
      if (view.kind === 'recording') startDictation();
      else if (view.kind === 'message') anchor = screen.getCursorScreenPoint();
      else if (view.kind === 'writing') inDictation = true;
    }
    shown = view.kind;
    const sent = emit(win.webContents, overlayChannels.view, view);
    if (view.kind === 'hidden') {
      // The machine goes idle and then sends the end message in the same tick: wait for it before hiding.
      setImmediate(() => {
        if (!win.isDestroyed() && shown === 'hidden') win.hide();
      });
    } else if (!sent || !place(view)) {
      // Not sent: the page still shows the previous status, which must not be put on screen.
      win.hide();
    } else if (!win.isVisible()) {
      win.setAlwaysOnTop(true, 'screen-saver');
      win.showInactive(); // never show() or focus(): the app the user types in keeps the focus
    }
  });

  // On the window's own ipc, so only this page can ask. The page asks once per load and gets the current view.
  registerOverlayIpc(win.webContents.ipc, (e) => isOurSender(win.webContents, e.senderFrame?.url), {
    ready: () => emit(win.webContents, overlayChannels.view, model.current()),
  });
  win.webContents.on('render-process-gone', () => {
    if (!win.isDestroyed()) win.webContents.reload();
  });

  const replace = () => {
    if (!win.isDestroyed() && win.isVisible()) place(model.current());
  };
  screen.on('display-added', replace);
  screen.on('display-removed', replace);
  screen.on('display-metrics-changed', replace);

  return {
    window: win,
    begin() {
      startDictation();
      model.begin();
    },
    show: (view, showMs) => model.show(view, showMs),
    idle() {
      model.idle();
      const ended = dictation;
      setImmediate(() => {
        if (dictation === ended) inDictation = false;
      });
    },
    level(peakDbfs) {
      if (!win.isDestroyed() && shown === 'recording') emit(win.webContents, overlayChannels.level, { peakDbfs });
    },
    dispose() {
      model.dispose();
      screen.off('display-added', replace);
      screen.off('display-removed', replace);
      screen.off('display-metrics-changed', replace);
      if (!win.isDestroyed()) win.destroy();
    },
  };
}
