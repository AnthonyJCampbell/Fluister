// Test-only Electron main for host-restart.e2e.ts, bundled by that test (never by the app build). It runs the real
// speech host machinery (createSpeechHost: utilityProcess, MessageChannelMain, supervisor) and the real dictation
// flow (createApp: state machine, pipeline) with ParakeetEngine on a fake worker (stand-in for sherpa-onnx), and fakes
// for everything else, as the S16a test hook does. Exposes globalThis.__speechHostTest.
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { FakeClock, FakeHistoryStore, FakeRecorder, FakeSettingsStore } from '@fluister/core/contracts/fakes/index';
import { createLogger } from '@fluister/core/log/index';
import { FakeVad } from '@fluister/engines/fake/index';
import { ParakeetEngine } from '@fluister/engines/parakeet/engine';
import type { HostProcess } from '@fluister/engines/parakeet/supervisor';
import { createFakePlatform } from '@fluister/platform/fake/index';
import { app } from 'electron';
import { createLogSink } from './adapters/log-sink';
import { createApp, type OverlayView } from './app';
import { createSpeechHost, forkSpeechHost } from './speech-host';

export const SPEECH_HOST_TEST_KEY = '__speechHostTest';

const root = process.env['FLUISTER_TEST_ROOT'];
const worker = process.env['FLUISTER_SPEECH_HOST_TEST_WORKER'];
if (root === undefined || worker === undefined) app.exit(2);
else {
  app.setPath('userData', path.join(root, 'userData'));
  app.setPath('logs', path.join(root, 'logs'));
  app.on('window-all-closed', () => undefined);
  app.whenReady().then(
    () => start(root, worker),
    () => app.exit(1),
  );
}

async function start(rootDir: string, workerPath: string): Promise<void> {
  const logsDir = path.join(rootDir, 'logs');
  const logger = createLogger({ sink: createLogSink(logsDir), homeDir: homedir() });
  let decodeMs = 30_000;
  let current: HostProcess | null = null;
  let starts = 0;
  let transcribeSent = 0;
  const host = createSpeechHost({
    workerPath,
    logger,
    spawn: () => {
      starts++;
      current = forkSpeechHost({
        workerPath,
        env: { ...(process.env as Record<string, string>), FLUISTER_FAKE_DECODE_MS: String(decodeMs) },
      });
      return current;
    },
  });
  const send = host.send.bind(host);
  host.send = (m) => {
    if (m.type === 'transcribe') transcribeSent++;
    return send(m);
  };
  host.start();

  const engine = new ParakeetEngine(host, {
    resolveFile: (_m, f) => path.join(rootDir, 'models', f),
    vadModel: null,
    threads: 1,
  });
  const clock = new FakeClock(Date.now());
  const platform = createFakePlatform();
  const recorder = new FakeRecorder(clock);
  const views: OverlayView[] = [];
  const running = await createApp({
    platform,
    engine,
    vad: new FakeVad(),
    recorder,
    clock,
    logger,
    settings: new FakeSettingsStore(),
    history: new FakeHistoryStore(),
    overlay: { show: (view) => views.push(view) },
    findModel: async (id) => ({
      id,
      engine: 'parakeet',
      files: ['p/encoder.int8.onnx', 'p/decoder.int8.onnx', 'p/joiner.int8.onnx', 'p/tokens.txt'],
      builtIn: true,
    }),
    measuredRtf: () => null,
    newId: () => randomUUID(),
  });
  app.on('before-quit', () => host.stop());

  const settle = async () => {
    for (let i = 0; i < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  };
  const hook = {
    pressHotkey: (id: 'dictate') => platform.control.press(id),
    async advanceClock(ms: number) {
      for (let left = ms; left > 0; left -= 100) {
        clock.advance(Math.min(100, left));
        await settle();
      }
      await settle();
    },
    setMicSpeaking(on: boolean) {
      recorder.amplitude = on ? 10_000 : 0;
    },
    state: () => running.machine.state(),
    overlayViews: () => structuredClone(views),
    pastedTexts: () => platform.control.pasted.map((p) => p.text),
    flushLogs: () => logger.flush(),
    hostStarts: () => starts,
    transcribeSent: () => transcribeSent,
    setDecodeMs(ms: number) {
      decodeMs = ms;
    },
    /** Kills the running host from outside, as a native crash would end it. */
    killHost(): boolean {
      const pid = current?.pid;
      if (pid === undefined) return false;
      process.kill(pid);
      return true;
    },
  };
  Object.defineProperty(globalThis, SPEECH_HOST_TEST_KEY, { value: hook, enumerable: false });
}
