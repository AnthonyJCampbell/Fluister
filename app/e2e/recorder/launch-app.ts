// Launches app-main.ts (the app's own recorder wiring, S14b) against the built renderer and preloads, with Chromium's
// fake capture device playing a WAV file as the microphone. `audioRate` forces the recorder page's AudioContext rate
// (the resampler's e2e). Every Electron process it starts ends in close().
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, type ElectronApplication } from '@playwright/test';
import type { MicTiming } from '../../packages/desktop/src/main/adapters/recorder';
import { APP_DIR, DESKTOP_DIR } from '../../test-support/paths';

export interface AppDictation {
  pressedAt: number;
  firstFrameMs: number | null;
  timing: MicTiming | null;
  frames: number;
}

interface AppHook {
  ready(): Promise<{ sampleRate: number; worklet: boolean }>;
  dictate(): boolean;
  state(): string;
  dictations(): AppDictation[];
  cues(): string[];
  audioState(): string | null;
  recorderVisible(): boolean;
  pasted(): number;
  flushLogs(): Promise<void>;
  frameLengths(): number[];
  pcm(): string;
}

export interface LaunchedApp {
  app: ElectronApplication;
  root: string;
  call<K extends keyof AppHook>(name: K, ...args: Parameters<AppHook[K]>): Promise<Awaited<ReturnType<AppHook[K]>>>;
  close(): Promise<void>;
}

export async function launchAppRecorder(
  fakeAudioFile: string,
  opts: { switches?: string[]; vadModel?: string | null; audioRate?: number } = {},
): Promise<LaunchedApp> {
  const root = await mkdtemp(path.join(tmpdir(), 'fluister-app-recorder-'));
  const build = path.join(root, 'harness');
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-harness.mjs');
  execFileSync(process.execPath, [script, build], { env: { ...process.env, FLUISTER_HARNESS_ENTRY: 'app-main.ts' } });
  const app = await electron.launch({
    args: [
      '--use-fake-device-for-media-stream',
      // The file loops: a fake microphone never goes digitally silent (D31 would end the recording as lost).
      `--use-file-for-fake-audio-capture=${fakeAudioFile}`,
      ...(opts.switches ?? []),
      path.join(build, 'main.cjs'),
    ],
    env: {
      ...process.env,
      FLUISTER_RECORDER_ROOT: root,
      FLUISTER_RECORDER_DIST: path.join(DESKTOP_DIR, 'dist'),
      FLUISTER_APP_ROOT: path.join(APP_DIR, 'packages', 'desktop'),
      FLUISTER_APP_VAD_MODEL: opts.vadModel ?? '',
      FLUISTER_TEST_AUDIO_RATE: opts.audioRate === undefined ? '' : String(opts.audioRate),
    } as Record<string, string>,
  });
  await expect.poll(() => app.evaluate(() => '__appRecorder' in globalThis), { timeout: 20_000 }).toBe(true);
  const call: LaunchedApp['call'] = (name, ...args) =>
    app.evaluate(
      (_electron, { name, args }) => {
        const hook = (globalThis as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[
          '__appRecorder'
        ]!;
        return hook[name]!(...args) as never;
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
