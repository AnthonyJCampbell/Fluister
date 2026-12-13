import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CSV_HEADER, csvLine } from '../bench.mjs';
import { aggregate, applyRule, measured, parseCsv, quantile } from '../summarize.mjs';

const row = (o) => csvLine(CSV_HEADER.map((h) => o[h] ?? ''));
const runs = (base, clip, msList, w, audioMs) => msList.map((ms, i) => row({ ...base, clip, run: i + 1, ms, wer: w, audioMs, rtf: (ms / audioMs).toFixed(3) }));

function csv(configs) {
  const lines = [CSV_HEADER.join(',')];
  for (const { base, short, long, wer } of configs) {
    lines.push(...runs(base, 'en-5s', short, wer.en, 5000), ...runs(base, 'nl-5s', short, wer.nl, 5000),
      ...runs(base, 'en-30s', long, wer.en, 30000), ...runs(base, 'nl-30s', long, wer.nl, 30000));
  }
  return lines.join('\n');
}
const base = (candidate, model) => ({ candidate, engine: 'whisper', mode: 'server', variant: 'cpu', model, threads: 4, quality: 'fast', audioCtx: 0, live: false, loadMs: 900 });

test('parseCsv reads quoted cells', () => {
  assert.deepEqual(parseCsv('a,b\n"x,1","say ""hi"""\n'), [{ a: 'x,1', b: 'say "hi"' }]);
});

test('quantile: median and p95 of ten values', () => {
  const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.equal(quantile(xs, 0.5), 5);
  assert.equal(quantile(xs, 0.95), 10);
});

test('rule: too-slow configurations are dropped even with the best WER', () => {
  const configs = aggregate(parseCsv(csv([
    { base: base('slow', 'large'), short: [1600, 1700, 1650], long: [1900], wer: { en: 2, nl: 3 } },
    { base: base('ok', 'small'), short: [900, 950, 1000], long: [1500], wer: { en: 6, nl: 8 } },
  ])));
  const { pick, dropped } = applyRule(configs);
  assert.equal(pick.candidate, 'ok');
  assert.match(dropped[0].why, /5 s median 1650/);
});

test('rule: within 2 WER points the faster one wins; English and Dutch weigh equally', () => {
  const configs = aggregate(parseCsv(csv([
    { base: base('accurate', 'small'), short: [1200], long: [1800], wer: { en: 4, nl: 6 } }, // 5.0
    { base: base('quick', 'base'), short: [600], long: [900], wer: { en: 4, nl: 9.8 } }, // 6.9
    { base: base('bad', 'tiny'), short: [300], long: [500], wer: { en: 1, nl: 20 } }, // 10.5
  ])));
  const { pick, reason } = applyRule(configs);
  assert.equal(pick.candidate, 'quick');
  assert.match(reason, /2 configurations within 2 WER points/);
});

test('rule: a configuration missing a fixture is not eligible', () => {
  const lines = [CSV_HEADER.join(','), ...runs(base('partial', 'base'), 'en-5s', [500], 1, 5000)];
  const { pick, dropped } = applyRule(aggregate(parseCsv(lines.join('\n'))));
  assert.equal(pick, null);
  assert.match(dropped[0].why, /not measured/);
});

test('measured: RTF per model from the 30 s clips, best variant kept', () => {
  const configs = aggregate(parseCsv(csv([
    { base: base('cpu', 'small'), short: [900], long: [3000], wer: { en: 5, nl: 5 } },
    { base: { ...base('blas', 'small'), variant: 'blas' }, short: [900], long: [2400], wer: { en: 5, nl: 5 } },
  ])));
  assert.deepEqual(measured(configs), { small: { rtf: 0.08, engine: 'whisper', variant: 'blas' } });
});
