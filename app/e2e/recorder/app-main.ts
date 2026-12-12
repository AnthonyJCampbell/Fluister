// Test-only Electron main for app-recorder.e2e.ts (S14b), bundled by build-harness.mjs (never by the app build).
// It runs the app's own wiring around the microphone: createApp (state machine, pipeline) with the real recorder
// window and the real overlay window, as lifecycle/real-app.ts wires them, on Chromium's fake capture device. The
// platform and the engine are fakes (no shortcuts or pastes reach other apps); the VAD is the real Silero VAD when
// FLUISTER_APP_VAD_MODEL names a model file, otherwise the fake. Exposes globalThis.__appRecorder.
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Vad } from '@fluister/core/contracts/ports';
import { FakeHistoryStore } from '@fluister/core/contracts/fakes/index';
import { createLogger } from '@fluister/core/log/index';
import { FileSettingsStore } from '@fluister/core/settings/store';
import { FakeSpeechEngine, FakeVad } from '@fluister/engines/fake/index';
import { SherpaVad } from '@fluister/engines/vad/sherpa-vad';
import type { SherpaVadModule } from '@fluister/engines/vad/sherpa-vad';
import { createFakePlatform } from '@fluister/platform/fake/index';
import { app, session } from 'electron';
import type { MicTiming } from '../../packages/desktop/src/main/adapters/recorder';
import { systemClock } from '../../packages/desktop/src/main/adapters/clock';
import { NodeFileStore } from '../../packages/desktop/src/main/adapters/fs';
import { createLogSink } from '../../packages/desktop/src/main/adapters/log-sink';
import { createApp, type AppStatus, type CueName } from '../../packages/desktop/src/main/app';
import { createOverlay, registerOverlayWindow } from '../../packages/desktop/src/main/overlay-window';
import { installAppProtocol, registerAppScheme } from '../../packages/desktop/src/main/protocol';
import { createRecorder, registerRecorderWindow } from '../../packages/desktop/src/main/recorder-window';
import { hardenWebContents, installSessionSecurity } from '../../packages/desktop/src/main/security';
import { mayCaptureAudio } from '../../packages/desktop/src/main/windows';

const root = process.env['FLUISTER_RECORDER_ROOT']!;
const dist = process.env['FLUISTER_RECORDER_DIST']!;
app.setPath('userData', path.join(root, 'userData'));
app.setPath('sessionData', path.join(root, 'sessionData'));
app.setPath('temp', path.join(root, 'temp'));
app.setPath('logs', path.join(root, 'logs'));
app.setPath('crashDumps', path.join(root, 'crashDumps'));

registerAppScheme();
app.enableSandbox();
app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));
registerRecorderWindow();
registerOverlayWindow();
app.on('window-all-closed', () => undefined);

interface Dictation {
  pressedAt: number;
  /** ms from the shortcut press to the recorder's first frame in main. */
  firstFrameMs: number | null;
  timing: MicTiming | null;
  frames: number;
}

void app.whenReady().then(async () => {
  installAppProtocol(session.defaultSession, path.join(dist, 'renderer'));
  installSessionSecurity(session.defaultSession, { isPackaged: false, mayCaptureAudio });
  const ctx = { isPackaged: false, testMode: true, preloadDir: path.join(dist, 'preload') };
  const logger = createLogger({ sink: createLogSink(path.join(root, 'logs')), homeDir: homedir() });

  const rec = createRecorder(ctx);
  const recorder = rec.recorder;
  const platform = createFakePlatform();
  const engine = new FakeSpeechEngine();

  const vadModel = process.env['FLUISTER_APP_VAD_MODEL'];
  let vad: Vad = new FakeVad();
  if (vadModel !== undefined && vadModel !== '') {
    const sherpa = createRequire(path.join(process.env['FLUISTER_APP_ROOT']!, 'package.json'))(
      'sherpa-onnx-node',
    ) as SherpaVadModule;
    vad = new SherpaVad({ sherpa, model: vadModel });
  }

  const dictations: Dictation[] = [];
  const cues: CueName[] = [];
  const statuses: AppStatus[] = [];
  recorder.on('firstFrame', () => {
    const d = dictations.at(-1);
    if (d !== undefined && d.firstFrameMs === null) d.firstFrameMs = performance.now() - d.pressedAt;
  });
  recorder.onFrames(() => {
    const d = dictations.at(-1);
    if (d !== undefined) d.frames++;
  });
  recorder.onTiming((t) => {
    const d = dictations.at(-1);
    if (d !== undefined) d.timing = t;
  });

  const fluister = await createApp({
    platform,
    engine,
    vad,
    recorder,
    clock: systemClock,
    logger,
    settings: new FileSettingsStore(new NodeFileStore(path.join(root, 'userData', 'v2')), systemClock),
    history: new FakeHistoryStore(),
    overlay: createOverlay(ctx, { position: () => 'bottomCenter' }),
    findModel: async (id) => ({ id, engine: 'parakeet', files: [], builtIn: true }),
    measuredRtf: () => null,
    newId: () => randomUUID(),
    playCue: (cue) => {
      cues.push(cue);
      recorder.playCue(cue);
    },
    onStatus: (s) => statuses.push(s),
  });

  const hook = {
    ready: () => recorder.whenReady(),
    /** Presses the dictate shortcut (fake platform), as the user would. */
    dictate: () => {
      if (fluister.machine.state() === 'idle') {
        dictations.push({ pressedAt: performance.now(), firstFrameMs: null, timing: null, frames: 0 });
      }
      return platform.control.press('dictate') && platform.control.release('dictate');
    },
    state: () => fluister.machine.state(),
    dictations: () => dictations,
    cues: () => cues,
    audioState: () => recorder.audioState(),
    recorderVisible: () => rec.window.isVisible(),
    pasted: () => platform.control.pasted.length,
    flushLogs: () => logger.flush(),
  };
  Object.defineProperty(globalThis, '__appRecorder', { value: hook, enumerable: false });
});
