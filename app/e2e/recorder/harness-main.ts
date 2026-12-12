// A main process for the recorder e2e test and the manual check: the real shell pieces plus the recorder window.
// main.ts is S16's, so the recorder is not wired into the app yet. Built by build-harness.mjs; never part of the app.
// With FLUISTER_RECORDER_RUN=<mode> it runs one of the manual-check modes on the real microphone (see manual() below).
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

  const mode = process.env['FLUISTER_RECORDER_RUN'];
  if (mode !== undefined) await manual(mode, process.env['FLUISTER_RECORDER_ARG'] ?? '');
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const print = (line: Record<string, unknown>) => process.stdout.write(JSON.stringify(line) + '\n');
const ms = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v));

/**
 * Manual check modes (docs/v2/manual-checks/S14.md), on the real microphone. Prints JSON lines: timings, counts and
 * levels only, never device labels or audio.
 *   measure <n>    n dictations of 1.5 s, 2 s apart: the parts of each microphone start
 *   listen <s>     one dictation of s seconds: a level line every second, `lost` if the microphone goes away
 *   fallback       one 2 s dictation asking for a device that does not exist: reports the fallback
 *   cues           plays start, stop, done, error, one second apart
 *   idle           does nothing until closed (for Task Manager)
 */
async function manual(mode: string, arg: string): Promise<void> {
  const r = rec.recorder;
  await r.whenReady();
  await pause(1000);
  if (mode === 'measure') {
    const runs = Math.max(1, Number(arg) || 10);
    for (let i = 0; i < runs; i++) {
      resetStats();
      startCalledAt = performance.now();
      startCalledEpoch = Date.now();
      const started = await r.start(`m${i}`, { id: null, label: null });
      const startResolvedMs = performance.now() - startCalledAt;
      await pause(1500);
      stopCalledAt = performance.now();
      const stopped = await r.stop();
      await pause(50);
      const t = stats.timings[0];
      print({
        run: i,
        started: started.ok ? true : started.error,
        firstFrameInMainMs: ms(stats.firstFrameMs),
        startResolvedMs: ms(startResolvedMs),
        toPageMs: t ? t.commandAt - startCalledEpoch : null,
        devicesMs: ms(t?.devicesMs),
        getUserMediaMs: ms(t?.getUserMediaMs),
        graphMs: ms(t?.graphMs),
        firstSampleMs: ms(t?.firstSampleMs),
        trackSampleRate: t?.trackSampleRate ?? null,
        trackChannels: t?.trackChannels ?? null,
        peakDbfs: stopped.ok ? Math.round(stopped.value.peakDbfs) : stopped.error,
        tracksStoppedMs: ms(stats.micClosed[0]?.ms),
      });
      await pause(2000);
    }
  } else if (mode === 'listen' || mode === 'fallback') {
    const seconds = mode === 'fallback' ? 2 : Math.max(1, Number(arg) || 30);
    resetStats();
    const device = mode === 'fallback' ? { id: 'no-such-id', label: 'No such microphone' } : { id: null, label: null };
    const started = await r.start('listen', device);
    print({ started: started.ok ? true : started.error, usedFallback: started.ok ? started.value.usedFallback : null });
    let lastLevels = 0;
    let peak = -Infinity;
    const offLevel = r.onLevel((l) => (peak = Math.max(peak, l)));
    const offLost = r.on('lost', () => print({ event: 'lost', atSecondsRecorded: stats.samples / 16_000 }));
    for (let s = 1; s <= seconds && started.ok; s++) {
      await pause(1000);
      print({ second: s, samples: stats.samples, levels: stats.levels - lastLevels, peakDbfs: Math.round(peak) });
      lastLevels = stats.levels;
      peak = -Infinity;
    }
    offLevel();
    offLost();
    const stopped = await r.stop();
    await pause(50);
    print({
      stopped: stopped.ok ? { durationMs: Math.round(stopped.value.durationMs) } : stopped.error,
      lost: stats.lost,
      micClosed: stats.micClosed.map((c) => ({ tracksEnded: c.tracksEnded, ms: ms(c.ms) })),
    });
  } else if (mode === 'cues') {
    for (const name of ['start', 'stop', 'done', 'error'] as const) {
      r.playCue(name);
      await pause(1000);
      print({ cue: name, played: stats.cues.at(-1)?.played ?? false });
    }
  } else if (mode === 'idle') {
    print({ idle: true, pid: process.pid });
    return;
  }
  app.quit();
}
