import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wer, words } from '../lib/wer.mjs';

test('case and punctuation are ignored, accents are not', () => {
  assert.equal(wer('Ik heb één idee.', 'ik heb ÉÉN idee'), 0);
  assert.equal(wer('Ik heb één idee.', 'ik heb een idee'), 0.25);
});

test('insertions, deletions and substitutions each count once', () => {
  assert.equal(wer('a b c d', 'a x c d e'), 0.5);
  assert.equal(wer('a b c d', 'a b d'), 0.25);
});

test('apostrophes do not split words', () => {
  assert.deepEqual(words("didn't e-mail"), ['didnt', 'e', 'mail']);
});

test('an empty reference expects silence', () => {
  assert.equal(wer('', ''), 0);
  assert.equal(wer('', 'thank you'), 1);
});
