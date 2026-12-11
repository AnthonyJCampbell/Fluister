// Launches the recorder harness (harness-main.ts) against the built renderer and preload, with Chromium's fake capture
// device playing a WAV file as the microphone.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, type ElectronApplication } from '@playwright/test';
import type { CueName, MicTiming } from '../../packages/desktop/src/main/adapters/recorder';
import { DESKTOP_DIR } from '../../test-support/paths';

export interface HarnessStats {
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
  firstFrameMs: number | null;
  stopMs: number | null;
}

type Res = { ok: boolean; value?: Record<string, unknown>; error?: string };

interface Harness {
  ready(): Promise<{ sampleRate: number; worklet: boolean }>;
  reset(): void;
  start(id: string): Promise<Res>;
  stop(): Promise<Res>;
  cancel(): Promise<void>;
  playCue(name: CueName): void;
  listDevices(): Promise<number>;
  stats(): HarnessStats;
  pcm(): string;
}

export interface LaunchedRecorder {
  app: ElectronApplication;
  /** The harness's temp root: userData, sessionData, temp, logs and crash dumps all live here. */
  root: string;
  call<K extends keyof Harness>(name: K, ...args: Parameters<Harness[K]>): Promise<Awaited<ReturnType<Harness[K]>>>;
  close(): Promise<void>;
}

export async function launchRecorder(fakeAudioFile: string): Promise<LaunchedRecorder> {
  const root = await mkdtemp(path.join(tmpdir(), 'fluister-recorder-'));
  const build = path.join(root, 'harness');
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-harness.mjs');
  execFileSync(process.execPath, [script, build]);
  const app = await electron.launch({
    args: [
      '--use-fake-device-for-media-stream',
      // %noloop: the file plays once, then the fake device delivers silence.
      `--use-file-for-fake-audio-capture=${fakeAudioFile}%noloop`,
      path.join(build, 'main.cjs'),
    ],
    env: {
      ...process.env,
      FLUISTER_RECORDER_ROOT: root,
      FLUISTER_RECORDER_DIST: path.join(DESKTOP_DIR, 'dist'),
    } as Record<string, string>,
  });
  // The harness is installed after ready.
  await expect.poll(() => app.evaluate(() => '__recorderHarness' in globalThis), { timeout: 20_000 }).toBe(true);
  const call: LaunchedRecorder['call'] = (name, ...args) =>
    app.evaluate(
      (_electron, { name, args }) => {
        const harness = (globalThis as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[
          '__recorderHarness'
        ]!;
        return harness[name]!(...args) as never;
      },
      { name, args: args as unknown[] },
    );
  return {
    app,
    root,
    call,
    async close() {
      await app.close().catch(() => undefined);
      await rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
    },
  };
}
