// A main process for the recorder e2e test and the manual check: the real shell pieces plus the recorder window.
// main.ts is S16's, so the recorder is not wired into the app yet. Built by build-harness.mjs; never part of the app.
// With FLUISTER_RECORDER_MEASURE=<n> it records n short dictations from the real default microphone and prints one
// JSON line of start timings per dictation (no device labels, no audio), then quits (docs/v2/manual-checks/S14.md).
import path from 'node:path';
import { app, session } from 'electron';
import type { CueName, MicTiming } from '../../packages/desktop/src/main/adapters/recorder';
import { installAppProtocol, registerAppScheme } from '../../packages/desktop/src/main/protocol';
import {
  createRecorder,
  registerRecorderWindow,
  type RecorderWindow,
} from '../../packages/desktop/src/main/recorder-window';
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
app.on('window-all-closed', () => undefined);

interface Stats {
  firstFrames: number;
  frames: number;
  samples: number;
  levels: number;
  minLevel: number;
  maxLevel: number;
  lost: number;
  timings: MicTiming[];
  micClosed: { dictationId: string; tracksEnded: boolean; ms: number; sinceStopMs: number | null }[];
  cues: { name: CueName; played: boolean }[];
  /** ms from start() to the first frame event in main. */
  firstFrameMs: number | null;
  /** How long the last stop() took. */
  stopMs: number | null;
}

let rec: RecorderWindow;
let pcm: Int16Array[] = [];
let stats: Stats;
let startCalledAt = 0;
let startCalledEpoch = 0;
let stopCalledAt: number | null = null;

function resetStats(): void {
  pcm = [];
  stopCalledAt = null;
  stats = {
    firstFrames: 0,
    frames: 0,
    samples: 0,
    levels: 0,
    minLevel: 0,
    maxLevel: -Infinity,
    lost: 0,
    timings: [],
    micClosed: [],
    cues: [],
    firstFrameMs: null,
    stopMs: null,
  };
}
resetStats();

void app.whenReady().then(async () => {
  installAppProtocol(session.defaultSession, path.join(dist, 'renderer'));
  installSessionSecurity(session.defaultSession, { isPackaged: false, mayCaptureAudio });
  rec = createRecorder({ isPackaged: false, testMode: true, preloadDir: path.join(dist, 'preload') });
  const r = rec.recorder;
  r.on('firstFrame', () => {
    stats.firstFrames++;
    stats.firstFrameMs = performance.now() - startCalledAt;
  });
  r.on('lost', () => stats.lost++);
  r.onFrames((f) => {
    stats.frames++;
    stats.samples += f.length;
    pcm.push(f);
  });
  r.onLevel((l) => {
    stats.levels++;
    stats.minLevel = Math.min(stats.minLevel, l);
    stats.maxLevel = Math.max(stats.maxLevel, l);
  });
  r.onTiming((t) => stats.timings.push(t));
  r.onMicClosed((e) =>
    stats.micClosed.push({ ...e, sinceStopMs: stopCalledAt === null ? null : performance.now() - stopCalledAt }),
  );
  r.onCuePlayed((c) => stats.cues.push(c));

  const harness = {
    ready: () => r.whenReady(),
    reset: () => resetStats(),
    start: (id: string) => {
      startCalledAt = performance.now();
      startCalledEpoch = Date.now();
      return r.start(id, { id: null, label: null });
    },
    stop: () => {
      stopCalledAt = performance.now();
      return r.stop().then((res) => {
        stats.stopMs = performance.now() - stopCalledAt!;
        return res;
      });
    },
    cancel: () => r.cancel(),
    playCue: (name: CueName) => r.playCue(name),
    listDevices: () => r.listDevices().then((d) => d.length),
    stats: () => stats,
    /** The recorded audio, little-endian 16-bit, base64. */
    pcm: () => {
      const all = new Int16Array(stats.samples);
      let o = 0;
      for (const f of pcm) {
        all.set(f, o);
        o += f.length;
      }
      return Buffer.from(all.buffer, all.byteOffset, all.byteLength).toString('base64');
    },
  };
  Object.defineProperty(globalThis, '__recorderHarness', { value: harness, enumerable: false });

  const runs = Number(process.env['FLUISTER_RECORDER_MEASURE'] ?? '0');
  if (runs > 0) await measure(harness, runs);
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Manual check: n dictations of 1.5 s with 2 s between them; one JSON line per dictation on stdout. */
async function measure(
  h: { ready(): Promise<unknown>; start(id: string): Promise<unknown>; stop(): Promise<unknown> },
  runs: number,
) {
  await h.ready();
  await pause(1000);
  for (let i = 0; i < runs; i++) {
    resetStats();
    const started = await h.start(`m${i}`);
    const startResolvedMs = Math.round(performance.now() - startCalledAt);
    await pause(1500);
    const stopped = await h.stop();
    await pause(50);
    const t = stats.timings[0];
    process.stdout.write(
      JSON.stringify({
        run: i,
        started: (started as { ok: boolean }).ok,
        startResolvedMs,
        firstFrameInMainMs: stats.firstFrameMs === null ? null : Math.round(stats.firstFrameMs),
        toPageMs: t ? t.commandAt - startCalledEpoch : null,
        devicesMs: t ? Math.round(t.devicesMs) : null,
        getUserMediaMs: t ? Math.round(t.getUserMediaMs) : null,
        graphMs: t ? Math.round(t.graphMs) : null,
        firstSampleMs: t ? Math.round(t.firstSampleMs) : null,
        trackSampleRate: t?.trackSampleRate ?? null,
        trackChannels: t?.trackChannels ?? null,
        stopped: (stopped as { ok: boolean }).ok,
        tracksStoppedMs: stats.micClosed[0] ? Math.round(stats.micClosed[0].ms) : null,
      }) + '\n',
    );
    await pause(2000);
  }
  app.quit();
}
