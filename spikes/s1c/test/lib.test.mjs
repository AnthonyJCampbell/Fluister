import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { median, pooledWer, wordErrors, words } from '../lib/text.mjs';
import { readWav, repeatTo, writeWav } from '../lib/wav.mjs';

test('words ignores case and punctuation but keeps Dutch accents', () => {
  assert.deepEqual(words('Eén café, twee ideeën!'), ['eén', 'café', 'twee', 'ideeën']);
});

test('wordErrors counts substitutions, insertions and deletions', () => {
  assert.deepEqual(wordErrors('ask not what', 'ask not what'), { errors: 0, words: 3 });
  assert.deepEqual(wordErrors('ask not what', 'ask now'), { errors: 2, words: 3 });
  assert.deepEqual(wordErrors('ask', 'please ask me'), { errors: 2, words: 1 });
});

test('pooledWer weighs clips by their length', () => {
  assert.equal(pooledWer([{ errors: 1, words: 10 }, { errors: 0, words: 30 }]), 2.5);
  assert.equal(pooledWer([]), null);
});

test('median of odd and even counts', () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 3);
});

test('a WAV round trip keeps the samples, and repeatTo gives an exact length', () => {
  const dir = mkdtempSync(join(tmpdir(), 's1c-'));
  try {
    const file = join(dir, 'a.wav');
    writeWav(file, new Float32Array([0, 0.5, -0.5]));
    assert.deepEqual([...readWav(file)], [0, 0.5, -0.5]);
    const long = repeatTo(readWav(file), 1);
    assert.equal(long.length, 16000);
    assert.equal(long[4], 0.5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
