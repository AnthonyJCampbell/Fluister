import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickRelease } from '../fetch-engine.mjs';
import { encodeWav, parseWav, readWav16k, resample, toInt16, peakDbfs } from '../lib/wav.mjs';
import { wer, words } from '../lib/wer.mjs';
import { cleanEnv, cliArgs, parseVerboseJson, joinText } from '../lib/whisper.mjs';

test('words: lower case, diacritics kept, apostrophes joined', () => {
  assert.deepEqual(words("Ik heb één idee voor het café, didn't IT?"), ['ik', 'heb', 'één', 'idee', 'voor', 'het', 'café', 'didnt', 'it']);
});

test('wer: identical, punctuation-only differences, one substitution, insertions', () => {
  assert.equal(wer('Hello world.', 'hello, World'), 0);
  assert.equal(wer('a b c d', 'a x c d'), 25);
  assert.equal(wer('a b', 'a b c d'), 100);
  assert.equal(wer('', ''), 0);
  assert.equal(wer('', 'thank you'), 100);
});

test('wav: encode then parse round-trips 16 kHz mono', () => {
  const pcm = Int16Array.from([0, 1000, -1000, 32767, -32768]);
  const { rate, samples } = parseWav(encodeWav(pcm));
  assert.equal(rate, 16000);
  assert.deepEqual(Array.from(toInt16(samples)), [0, 1000, -1000, 32766, -32767]);
});

test('wav: stereo 48 kHz is mixed down and resampled to 16 kHz', () => {
  const frames = 4800;
  const buf = Buffer.alloc(44 + frames * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + frames * 4, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(48000, 24); buf.writeUInt32LE(192000, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i += 1) { buf.writeInt16LE(16384, 44 + i * 4); buf.writeInt16LE(0, 46 + i * 4); }
  const { rate, samples } = parseWav(buf);
  assert.equal(rate, 48000);
  const out = resample(samples, rate);
  assert.equal(out.length, 1600);
  assert.ok(Math.abs(out[800] - 0.25) < 1e-6);
});

test('peakDbfs: silence is -Infinity, full scale is about 0', () => {
  assert.equal(peakDbfs(new Int16Array(10)), -Infinity);
  assert.ok(Math.abs(peakDbfs(Int16Array.from([-32768]))) < 1e-9);
});

test('parseVerboseJson: server shape keeps probabilities and maps language probability', () => {
  const t = parseVerboseJson({
    language: 'dutch', language_probabilities: { en: 0.05, nl: 0.9 },
    segments: [{ text: ' Hallo ', no_speech_prob: 0.1, avg_logprob: -0.2 }, { text: 'daar' }],
  });
  assert.equal(t.language, 'nl');
  assert.equal(t.languageName, 'dutch');
  assert.equal(t.languageProbability, 0.9);
  assert.deepEqual(t.segments[0], { text: 'Hallo', noSpeechProb: 0.1, avgLogprob: -0.2 });
  assert.equal(joinText(t), 'Hallo daar');
});

test('parseVerboseJson: cli -oj shape', () => {
  const t = parseVerboseJson({ result: { language: 'en' }, transcription: [{ text: ' a' }, { text: ' b' }] });
  assert.equal(t.language, 'en');
  assert.equal(joinText(t), 'a b');
});

test('cleanEnv removes every GGML_ variable, any case', () => {
  assert.deepEqual(cleanEnv({ PATH: 'x', GGML_NTHREADS: '1', ggml_x: '2' }), { PATH: 'x' });
});

test('cliArgs: quality and -ac map to flags', () => {
  const a = cliArgs({ model: 'm', threads: 4, language: 'nl', quality: 'accurate', audioCtx: 768, wavPath: 'w', outBase: 'o' });
  assert.deepEqual(a.slice(a.indexOf('-bs'), a.indexOf('-bs') + 4), ['-bs', '5', '-bo', '5']);
  assert.ok(a.includes('-ac') && a.includes('768') && a.includes('--suppress-nst'));
  assert.ok(!cliArgs({ model: 'm', threads: 4, language: 'en', quality: 'fast', audioCtx: 0, wavPath: 'w', outBase: 'o' }).includes('-ac'));
});

test('pickRelease: newest bNNNN with both Windows assets', () => {
  const asset = (name) => ({ name });
  const both = [asset('whisper-bin-x64.zip'), asset('whisper-blas-bin-x64.zip')];
  const releases = [
    { tag_name: 'v1.9.6', assets: both },
    { tag_name: 'b5907', assets: [asset('whisper-bin-x64.zip')] },
    { tag_name: 'b5454', assets: both },
    { tag_name: 'b5000', assets: both },
  ];
  assert.equal(pickRelease(releases).tag_name, 'b5454');
  assert.equal(pickRelease(releases, 'b5000').tag_name, 'b5000');
  assert.equal(pickRelease(releases, 'b5907'), null);
});

test('readWav16k is exported', () => assert.equal(typeof readWav16k, 'function'));
