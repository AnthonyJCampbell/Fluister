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
  // FLUISTER_TEST_AUDIO_RATE=<hz>: the recorder page's AudioContext runs at that rate instead of the 16 kHz it asks for
  // (as if Chromium did not honour it, §4.3), through a script injected over the DevTools protocol, then a reload.
  const forcedRate = Number(process.env['FLUISTER_TEST_AUDIO_RATE'] ?? '');
  if (Number.isInteger(forcedRate) && forcedRate > 0) {
    const dbg = rec.window.webContents.debugger;
    dbg.attach('1.3');
    await dbg.sendCommand('Page.enable');
    await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
      source: `{
        const Native = window.AudioContext;
        window.AudioContext = class extends Native {
          constructor(options) { super({ ...(options || {}), sampleRate: ${forcedRate} }); }
        };
      }`,
    });
    rec.window.webContents.reload();
  }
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
  /** The last dictation's frames, for the resampler e2e (test process memory only). */
  let pcm: Int16Array[] = [];
  recorder.onFrames((f) => {
    const d = dictations.at(-1);
    if (d !== undefined) d.frames++;
    pcm.push(f);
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
    /** The page's last `ready` (after a reload, the new one once it has come). */
    ready: () => recorder.whenReady(),
    /** Presses the dictate shortcut (fake platform), as the user would. */
    dictate: () => {
      if (fluister.machine.state() === 'idle') {
        dictations.push({ pressedAt: performance.now(), firstFrameMs: null, timing: null, frames: 0 });
        pcm = [];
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
    /** Frame lengths of the last dictation. */
    frameLengths: () => pcm.map((f) => f.length),
    /** The last dictation's audio, little-endian 16-bit, base64. */
    pcm: () => {
      const all = new Int16Array(pcm.reduce((n, f) => n + f.length, 0));
      let o = 0;
      for (const f of pcm) {
        all.set(f, o);
        o += f.length;
      }
      return Buffer.from(all.buffer, all.byteOffset, all.byteLength).toString('base64');
    },
  };
  Object.defineProperty(globalThis, '__appRecorder', { value: hook, enumerable: false });
});
