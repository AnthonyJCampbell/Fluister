// S14b (#75, SPEC §4.3): should the AudioContext not run at 16 kHz, the worklet resamples to 16 kHz itself. The
// recorder page's context is forced to 48 kHz (launch-app.ts `audioRate`); the app still records, main still gets
// 100 ms frames of 16 kHz audio, and the fake microphone's jfk.wav comes through whole: correlated at both ends, its
// length within ±100 ms.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { FIXTURES_DIR } from '../../test-support/paths';
import { correlation, findOffset, wavSamples } from './align';
import { launchAppRecorder, type LaunchedApp } from './launch-app';

const RATE = 16_000;
const FORCED_RATE = 48_000;
const FIXTURE = path.join(FIXTURES_DIR, 'audio', 'jfk.wav');

let r: LaunchedApp;
let fixture: Int16Array;

test.beforeAll(async () => {
  const wav = wavSamples(await readFile(FIXTURE));
  expect(wav.sampleRate).toBe(RATE);
  fixture = wav.samples;
  r = await launchAppRecorder(FIXTURE, { audioRate: FORCED_RATE });
});

test.afterAll(async () => {
  await r?.close();
});

test('a 48 kHz AudioContext still records: 16 kHz frames of 100 ms, the fixture whole and in time', async () => {
  test.setTimeout(60_000);
  // The page reloads with the forced rate and says ready again.
  await expect.poll(async () => (await r.call('ready')).sampleRate, { timeout: 20_000 }).toBe(FORCED_RATE);
  expect(await r.call('audioState')).toBe('running');

  expect(await r.call('dictate')).toBe(true);
  // A second past the fixture's end (the fake device starts the file a little after the microphone opens).
  await expect
    .poll(async () => (await r.call('dictations')).at(-1)?.frames ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(Math.ceil((fixture.length + RATE) / 1600));
  expect(await r.call('dictate')).toBe(true);
  await expect.poll(() => r.call('state'), { timeout: 10_000 }).toBe('idle');

  const lengths = await r.call('frameLengths');
  expect(lengths.slice(0, -1).every((n) => n === 1600)).toBe(true);
  const b = Buffer.from(await r.call('pcm'), 'base64');
  const recording = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  expect(recording.length).toBe(lengths.reduce((n, l) => n + l, 0));

  // The same alignment as recorder.e2e.ts: start from the fixture's second second, end ±150 ms around it.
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
  expect(Math.abs(end - start)).toBeLessThanOrEqual(RATE / 10);
  expect(await r.call('pasted')).toBe(1);
});
