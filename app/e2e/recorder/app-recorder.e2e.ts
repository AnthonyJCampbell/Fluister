// S14b (#72, SPEC §4.3, §7): the microphone start in the app's own wiring (createApp with the real recorder and overlay
// windows, app-main.ts) on Chromium's fake capture device. After 30 s idle with the recorder window hidden, the first
// frame reaches main within 400 ms of the shortcut, the AudioContext stays `running` between dictations, and main adds
// next to nothing to the page's own start: the VAD stream (synchronous Silero set-up in main, the cause found in #72)
// is built after the first frame. Uses the real Silero VAD when the dev cache has it (`npm run fetch:models`).
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { cachedModelFile } from '../../packages/engines/src/vad/engine-files.test-util';
import { FIXTURES_DIR } from '../../test-support/paths';
import { launchAppRecorder, type LaunchedApp } from './launch-app';

const FIXTURE = path.join(FIXTURES_DIR, 'audio', 'jfk.wav');
const VAD_MODEL = cachedModelFile('silero-vad', 'silero_vad.onnx');
/** SPEC §7: key-down → first audio frame, the limit. */
const FIRST_FRAME_LIMIT_MS = 400;
/** What main may add on top of the page's own start (IPC both ways); the VAD set-up used to add 55–600 ms. */
const MAIN_OVERHEAD_LIMIT_MS = 50;
const IDLE_MS = 30_000;

let r: LaunchedApp;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(60_000);
  r = await launchAppRecorder(FIXTURE, { vadModel: VAD_MODEL });
  expect(await r.call('ready')).toEqual({ sampleRate: 16_000, worklet: true });
  expect(await r.call('audioState')).toBe('running');
  // The first start in a process opens Chromium's capture service (700–800 ms with the fake device); §7 is about the
  // starts after it, which is what the app does all day.
  await dictation();
  expect(await r.call('pasted')).toBe(1);
});

test.afterAll(async () => {
  await r?.close();
});

/** One dictation through the app: shortcut, first frame, a second of audio, shortcut again, back to idle. */
async function dictation(): Promise<{ firstFrameMs: number; firstSampleMs: number }> {
  expect(await r.call('dictate')).toBe(true);
  await expect
    .poll(async () => (await r.call('dictations')).at(-1)?.frames ?? 0, { timeout: 5_000 })
    .toBeGreaterThanOrEqual(10);
  expect(await r.call('dictate')).toBe(true);
  await expect.poll(() => r.call('state'), { timeout: 10_000 }).toBe('idle');
  const d = (await r.call('dictations')).at(-1)!;
  expect(d.firstFrameMs).not.toBeNull();
  expect(d.timing).not.toBeNull();
  return { firstFrameMs: d.firstFrameMs!, firstSampleMs: d.timing!.firstSampleMs };
}

test('first frame within 400 ms after 30 s idle, window hidden; the AudioContext stays running', async () => {
  test.setTimeout(90_000);
  expect(await r.call('recorderVisible')).toBe(false);
  expect(await r.call('audioState')).toBe('running');

  const idleUntil = Date.now() + IDLE_MS;
  await expect.poll(() => Date.now() >= idleUntil, { timeout: IDLE_MS + 5_000, intervals: [1_000] }).toBe(true);
  expect(await r.call('audioState')).toBe('running');
  expect(await r.call('recorderVisible')).toBe(false);

  const after = await dictation();
  expect(after.firstFrameMs).toBeLessThanOrEqual(FIRST_FRAME_LIMIT_MS);
  expect(after.firstFrameMs - after.firstSampleMs).toBeLessThanOrEqual(MAIN_OVERHEAD_LIMIT_MS);
  expect(await r.call('audioState')).toBe('running');
  expect(await r.call('cues')).toEqual(['start', 'stop', 'done', 'start', 'stop', 'done']);
});

test('quick dictations in a row: each first frame within 400 ms, main adds at most 50 ms', async () => {
  test.setTimeout(60_000);
  for (let i = 0; i < 3; i++) {
    const d = await dictation();
    expect(d.firstFrameMs).toBeLessThanOrEqual(FIRST_FRAME_LIMIT_MS);
    expect(d.firstFrameMs - d.firstSampleMs).toBeLessThanOrEqual(MAIN_OVERHEAD_LIMIT_MS);
  }
  expect(await r.call('audioState')).toBe('running');
});
