import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planSegments } from '../lib/cuts.mjs';

const RATE = 16000;
/** Constant "noise" of `ms`, with optional quiet stretches [[fromMs, toMs], …]. */
function audio(ms, quiet = []) {
  const samples = new Float32Array((ms * RATE) / 1000).fill(0.5);
  for (const [from, to] of quiet) samples.fill(0, (from * RATE) / 1000, (to * RATE) / 1000);
  return samples;
}
const region = (startMs, endMs) => ({ startMs, endMs });
const shape = (segments) => segments.map((s) => [s.startMs, s.endMs, s.reason]);

test('no speech gives no segments', () => {
  assert.deepEqual(planSegments([], audio(5000)), []);
});

test('speech is padded by 200 ms and clamped to the recording', () => {
  assert.deepEqual(shape(planSegments([region(100, 1900)], audio(2000))), [[0, 2000, 'end']]);
  assert.deepEqual(shape(planSegments([region(1000, 2000)], audio(5000))), [[800, 2200, 'end']]);
});

test('a 500 ms pause after 3 s of speech cuts', () => {
  const got = planSegments([region(1000, 4000), region(4500, 6000)], audio(7000));
  assert.deepEqual(shape(got), [[800, 4200, 'pause'], [4300, 6200, 'end']]);
  assert.equal(got[0].decidedAtMs, 4500);
  assert.equal(got[1].decidedAtMs, 7000);
});

test('a 499 ms pause does not cut', () => {
  const got = planSegments([region(1000, 4000), region(4499, 6000)], audio(6200));
  assert.deepEqual(shape(got), [[800, 6200, 'end']]);
});

test('a long pause after less than 3 s of speech does not cut', () => {
  const got = planSegments([region(0, 2999), region(6000, 7000)], audio(7200));
  assert.deepEqual(shape(got), [[0, 7200, 'end']]);
});

test('speech is summed over regions since the last cut; pauses do not count', () => {
  const got = planSegments([region(0, 1600), region(1900, 3300), region(4000, 5000)], audio(6000));
  assert.deepEqual(shape(got), [[0, 3500, 'pause'], [3800, 5200, 'end']]);
  assert.equal(got[0].speechMs, 3000);
});

test('trailing silence after enough speech is a pause cut, not a tail', () => {
  const got = planSegments([region(0, 4000)], audio(6000));
  assert.deepEqual(shape(got), [[0, 4200, 'pause']]);
});

test('without a pause the segment is cut at the quietest 100 ms of its last 3 s', () => {
  const samples = audio(40000, [[26000, 26100]]);
  const got = planSegments([region(0, 40000)], samples);
  assert.deepEqual(shape(got), [[0, 26050, 'max-length'], [26050, 40000, 'end']]);
  assert.equal(got[0].decidedAtMs, 28000);
});

test('a quiet stretch before the last 3 s is not used', () => {
  const samples = audio(40000, [[10000, 10100], [27000, 27100]]);
  assert.equal(planSegments([region(0, 40000)], samples)[0].endMs, 27050);
});

test('very long speech is cut repeatedly and loses no sample', () => {
  const got = planSegments([region(0, 90000)], audio(90000));
  for (const s of got) assert.ok(s.endMs - s.startMs <= 28000, `segment of ${s.endMs - s.startMs} ms`);
  assert.equal(got[0].startMs, 0);
  assert.equal(got.at(-1).endMs, 90000);
  for (let i = 1; i < got.length; i++) assert.equal(got[i].startMs, got[i - 1].endMs);
});

test('after a forced cut inside silence, the next segment starts at the next speech', () => {
  const got = planSegments([region(0, 1000), region(60000, 61000)], audio(62000, [[1000, 60000]]));
  assert.equal(got.length, 2);
  assert.equal(got[0].reason, 'max-length');
  assert.deepEqual(shape(got).at(-1), [59800, 61200, 'end']);
});

test('the thresholds are parameters', () => {
  const regions = [region(0, 1000), region(1300, 2000)];
  const got = planSegments(regions, audio(3000), { minPauseMs: 300, minSpeechMs: 1000 });
  assert.deepEqual(shape(got), [[0, 1200, 'pause'], [1200, 2200, 'end']]);
});

test('paddings of neighbouring segments never overlap', () => {
  const got = planSegments([region(0, 1000), region(1300, 2000)], audio(3000), { minPauseMs: 300, minSpeechMs: 1000 });
  assert.ok(got[1].startMs >= got[0].endMs);
});
