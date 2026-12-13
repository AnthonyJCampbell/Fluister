import assert from 'node:assert/strict';
import { test } from 'node:test';
import { schedule, shortenSilences, slice } from '../lib/live.mjs';
import { csvLine } from '../bench.mjs';
import { audioCtxFor } from '../lib/engines.mjs';

test('schedule: engine keeps up -> only the tail counts after release', () => {
  const r = schedule([{ decidedAtMs: 5000 }, { decidedAtMs: 12000 }, { decidedAtMs: 20000 }], [800, 900, 700], 20000);
  assert.deepEqual(r.finishes, [5800, 12900, 20700]);
  assert.equal(r.afterReleaseMs, 700);
});

test('schedule: a slow engine builds a queue that spills past release', () => {
  const r = schedule([{ decidedAtMs: 1000 }, { decidedAtMs: 2000 }, { decidedAtMs: 3000 }], [3000, 3000, 500], 3000);
  assert.deepEqual(r.finishes, [4000, 7000, 7500]);
  assert.equal(r.afterReleaseMs, 4500);
});

test('shortenSilences: gaps over 1 s become 1 s, speech and padding stay', () => {
  const ms = (n) => n * 16;
  const audio = new Int16Array(ms(10000)).fill(1);
  const out = shortenSilences(audio, [{ startMs: 3000, endMs: 4000 }, { startMs: 4500, endMs: 5000 }], { padMs: 200 });
  // leading 2800 -> 1000; speech 2800..5200 kept (gap 4200..4300 short); tail 4800 -> 1000
  assert.equal(out.length, ms(1000 + 2400 + 1000));
});

test('shortenSilences: no speech regions -> unchanged', () => {
  const audio = new Int16Array(160);
  assert.equal(shortenSilences(audio, []), audio);
});

test('slice: milliseconds to samples', () => {
  assert.equal(slice(new Int16Array(16000), { startMs: 250, endMs: 750 }).length, 8000);
});

test('audioCtxFor: 50 frames per second plus 1 s, capped at 1500', () => {
  assert.equal(audioCtxFor(5 * 16000), 300);
  assert.equal(audioCtxFor(60 * 16000), 1500);
});

test('csvLine quotes commas and quotes', () => {
  assert.equal(csvLine(['a', 'b,c', 'say "hi"', null, 1.5]), 'a,"b,c","say ""hi""",,1.5');
});
