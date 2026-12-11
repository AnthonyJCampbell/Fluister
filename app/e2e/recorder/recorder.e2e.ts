// S14 (SPEC §4.3, rule §2.3): the real recorder window in Chromium, with the fake capture device playing jfk.wav as the
// microphone. Checks that the fixture arrives whole (its length within ±100 ms, correlated at both ends), the first
// frame fires, the tracks stop within 500 ms of stop and cancel, nothing reaches the disk, and a cue plays.
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { FIXTURES_DIR } from '../../test-support/paths';
import { correlation, findOffset, wavSamples } from './align';
import { launchRecorder, type LaunchedRecorder } from './launch';

const RATE = 16_000;
const FIXTURE = path.join(FIXTURES_DIR, 'audio', 'jfk.wav');

let r: LaunchedRecorder;
let fixture: Int16Array;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const wav = wavSamples(await readFile(FIXTURE));
  expect(wav.sampleRate).toBe(RATE);
  fixture = wav.samples;
  r = await launchRecorder(FIXTURE);
  expect(await r.call('ready')).toEqual({ sampleRate: RATE, worklet: true });
});

test.afterAll(async () => {
  await r?.close();
});

async function allFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await allFiles(p)));
    else out.push(p);
  }
  return out;
}

let recording: Int16Array;

test('records the whole fixture: first frame, 100 ms frames, its length within ±100 ms, tracks stopped ≤ 500 ms', async () => {
  test.setTimeout(60_000);
  await r.call('reset');
  const started = await r.call('start', 'e2e-1');
  expect(started).toEqual({ ok: true, value: { usedFallback: false, fallbackLabel: null } });
  await expect.poll(async () => (await r.call('stats')).firstFrames, { timeout: 5_000 }).toBe(1);

  // The fake device starts the file a little after the microphone opens; record a second past its end.
  await expect
    .poll(async () => (await r.call('stats')).samples, { timeout: 30_000 })
    .toBeGreaterThan(fixture.length + RATE);
  const stopped = await r.call('stop');
  expect(stopped.ok).toBe(true);

  const stats = await r.call('stats');
  expect(stats.firstFrames).toBe(1);
  expect(stats.firstFrameMs).not.toBeNull();
  expect(stats.lost).toBe(0);
  // 100 ms frames (the last one may be shorter): frames × 1600 covers the samples.
  expect(stats.frames).toBe(Math.ceil(stats.samples / 1600));
  expect((stopped.value as { durationMs: number }).durationMs).toBe((stats.samples * 1000) / RATE);
  // Levels: at most 30 per second of audio.
  expect(stats.levels).toBeLessThanOrEqual(Math.ceil((stats.samples / RATE) * 30));
  expect(stats.maxLevel).toBeLessThanOrEqual(0);
  expect(stats.maxLevel).toBeGreaterThan(-20);
  // Rule §2.3: every track stopped, within 500 ms of stop.
  expect(stats.micClosed).toHaveLength(1);
  expect(stats.micClosed[0]!.tracksEnded).toBe(true);
  expect(stats.micClosed[0]!.sinceStopMs!).toBeLessThanOrEqual(500);
  // The worklet answered the stop with its last partial frame and 'ended' (stop does not wait out its 300 ms limit).
  expect(stats.stopMs!).toBeLessThan(250);
  // The parts of the start were measured once.
  expect(stats.timings).toHaveLength(1);
  expect(stats.timings[0]!.firstSampleMs).toBeGreaterThanOrEqual(stats.timings[0]!.getUserMediaMs);

  const b = Buffer.from(await r.call('pcm'), 'base64');
  recording = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  expect(recording.length).toBe(stats.samples);

  // Where the fixture starts, from its second second; and where its last second sits, searched ±150 ms around that.
  const start = findOffset(recording, fixture, 3 * RATE, RATE);
  expect(correlation(recording, start + RATE, fixture, RATE, RATE)).toBeGreaterThan(0.9);
  const lastSecond = fixture.length - RATE;
  let end = start;
  let best = -Infinity;
  for (let d = -2400; d <= 2400; d += 2) {
    const o = start + d + lastSecond;
    if (o < 0 || o + RATE > recording.length) continue;
    const c = correlation(recording, o, fixture, lastSecond, RATE);
    if (c > best) {
      best = c;
      end = start + d;
    }
  }
  expect(best).toBeGreaterThan(0.9);
  // The fixture's length in the recording matches the fixture within ±100 ms: no frames lost or doubled. (Chromium may
  // insert a 10 ms buffer of silence upstream of the worklet when its capture FIFO runs dry; that stays inside this.)
  expect(Math.abs(end - start)).toBeLessThanOrEqual(RATE / 10);
});

test('nothing reaches the disk: no audio files and no recorded samples in any file', async () => {
  expect(recording.length).toBeGreaterThan(RATE);
  // Three 64-byte probes from the middle of the speech.
  const bytes = Buffer.from(recording.buffer);
  const probes = [3, 5, 8].map((s) => bytes.subarray(s * RATE * 2, s * RATE * 2 + 64));
  const files = await allFiles(r.root);
  expect(files.length).toBeGreaterThan(0);
  for (const f of files) {
    expect(path.extname(f).toLowerCase(), f).not.toMatch(/^\.(wav|pcm|raw|webm|ogg|opus|weba)$/);
    if ((await stat(f)).size > 64 * 1024 * 1024) continue;
    const content = await readFile(f).catch(() => null);
    if (content === null) continue;
    for (const p of probes) expect(content.includes(p), f).toBe(false);
  }
});

test('a second dictation reuses the running audio engine; cancel stops the tracks within 500 ms', async () => {
  await r.call('reset');
  expect((await r.call('start', 'e2e-2')).ok).toBe(true);
  await expect.poll(async () => (await r.call('stats')).frames, { timeout: 5_000 }).toBeGreaterThan(2);
  await r.call('cancel');
  await expect.poll(async () => (await r.call('stats')).micClosed.length, { timeout: 2_000 }).toBe(1);
  const stats = await r.call('stats');
  expect(stats.micClosed[0]).toMatchObject({ dictationId: 'e2e-2', tracksEnded: true });
  expect(stats.micClosed[0]!.ms).toBeLessThanOrEqual(500);
  // The graph was already running: connecting the microphone is cheap.
  expect(stats.timings[0]!.graphMs).toBeLessThan(50);
  // After cancel, stop has nothing.
  expect(await r.call('stop')).toEqual({ ok: false, error: 'no_audio' });
});

test('a cue plays, for each of the four names', async () => {
  await r.call('reset');
  for (const name of ['start', 'stop', 'done', 'error'] as const) await r.call('playCue', name);
  await expect.poll(async () => (await r.call('stats')).cues.length, { timeout: 5_000 }).toBe(4);
  expect((await r.call('stats')).cues).toEqual([
    { name: 'start', played: true },
    { name: 'stop', played: true },
    { name: 'done', played: true },
    { name: 'error', played: true },
  ]);
});

test('lists the fake capture device', async () => {
  expect(await r.call('listDevices')).toBeGreaterThan(0);
});
