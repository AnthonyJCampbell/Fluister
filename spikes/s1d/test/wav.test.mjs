import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeWav } from '../lib/wav.mjs';

function wav({ format = 1, channels = 1, rate = 16000, bits = 16, payload }) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(36 + payload.length, 4);
  head.write('WAVEfmt ', 8, 'latin1');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(format, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE((rate * channels * bits) / 8, 28);
  head.writeUInt16LE((channels * bits) / 8, 32);
  head.writeUInt16LE(bits, 34);
  head.write('data', 36, 'latin1');
  head.writeUInt32LE(payload.length, 40);
  return Buffer.concat([head, payload]);
}

test('16-bit stereo is mixed down to mono', () => {
  const payload = Buffer.alloc(8);
  [16384, 0, -16384, -16384].forEach((v, i) => payload.writeInt16LE(v, i * 2));
  const got = decodeWav(wav({ channels: 2, rate: 48000, payload }));
  assert.equal(got.sampleRate, 48000);
  assert.deepEqual([...got.samples], [0.25, -0.5]);
});

test('32-bit float is read as is', () => {
  const payload = Buffer.alloc(4);
  payload.writeFloatLE(-0.5, 0);
  assert.deepEqual([...decodeWav(wav({ format: 3, bits: 32, payload })).samples], [-0.5]);
});

test('a file that is not WAV is refused', () => {
  assert.throws(() => decodeWav(Buffer.from('ftypM4A not a wav at all')), /not a WAV file/);
});
