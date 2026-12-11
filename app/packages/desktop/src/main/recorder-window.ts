// The hidden recorder window (SPEC §3.5, §4.3): created at start-up, never shown, not throttled in the background, the
// only window that may capture audio (§3.7). S16 calls registerRecorderWindow() before ready and createRecorder()
// after it, and passes the result to createApp() as the Recorder port and as playCue.
import type { Clock } from '@fluister/core/contracts/ports';
import { systemPreferences, type BrowserWindow } from 'electron';
import { createWindowRecorder, type MicAccess, type WindowRecorder } from './adapters/recorder';
import type { IpcRefused } from './ipc/register';
import { AUDIO_CAPTURE_KIND, createWindow, isOurSender, registerWindowKind, type WindowContext } from './windows';

export const RECORDER_KIND = AUDIO_CAPTURE_KIND;

export function registerRecorderWindow(): void {
  registerWindowKind({
    kind: RECORDER_KIND,
    page: 'recorder',
    preload: 'recorder',
    audioCapture: true,
    // A hidden window is throttled by default; the audio graph and the frame posts must not be (§3.5).
    backgroundThrottling: false,
    options: {
      show: false,
      width: 1,
      height: 1,
      frame: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      title: 'Fluister recorder',
    },
  });
}

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout(fn, ms) {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
};

/** macOS asks; Windows reports the privacy switch. Anything unexpected counts as unknown (then getUserMedia decides). */
function micAccess(): MicAccess {
  try {
    return systemPreferences.getMediaAccessStatus('microphone');
  } catch {
    return 'unknown';
  }
}

export interface RecorderWindow {
  window: BrowserWindow;
  recorder: WindowRecorder;
  dispose(): void;
}

export function createRecorder(
  ctx: WindowContext,
  opts: { clock?: Clock; onRefused?: (err: IpcRefused) => void } = {},
): RecorderWindow {
  const win = createWindow(RECORDER_KIND, ctx);
  const contents = win.webContents;
  const recorder = createWindowRecorder({
    target: () => (win.isDestroyed() || contents.isDestroyed() ? null : contents),
    // On the window's own ipc, so only this page can feed the recorder.
    ipc: contents.ipc,
    isOurs: (e) => e.sender === contents && isOurSender(contents, e.senderFrame?.url),
    micAccess,
    clock: opts.clock ?? realClock,
    ...(opts.onRefused === undefined ? {} : { onRefused: opts.onRefused }),
  });
  // A crashed page loses its microphone and its audio graph: tell the dictation, then bring the page back.
  contents.on('render-process-gone', () => {
    recorder.pageGone();
    if (!win.isDestroyed()) contents.reload();
  });
  return {
    window: win,
    recorder,
    dispose() {
      recorder.dispose();
      if (!win.isDestroyed()) win.destroy();
    },
  };
}
