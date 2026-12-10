// 16 kHz mono WAV reading and writing, enough for the public clips used here.
import { readFileSync, writeFileSync } from 'node:fs';

/** Float samples of a 16-bit PCM or 32-bit float mono WAV. */
export function readWav(path) {
  const buf = readFileSync(path);
  if (buf.toString('latin1', 0, 4) !== 'RIFF') throw new Error(`not a WAV file: ${path}`);
  let at = 12;
  let format;
  let channels;
  let rate;
  let bits;
  while (at + 8 <= buf.length) {
    const id = buf.toString('latin1', at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    if (id === 'fmt ') {
      format = buf.readUInt16LE(at + 8);
      channels = buf.readUInt16LE(at + 10);
      rate = buf.readUInt32LE(at + 12);
      bits = buf.readUInt16LE(at + 22);
    } else if (id === 'data') {
      if (channels !== 1 || rate !== 16000) throw new Error(`expected 16 kHz mono: ${path}`);
      const end = Math.min(at + 8 + size, buf.length);
      const step = bits / 8;
      const samples = new Float32Array(Math.floor((end - at - 8) / step));
      for (let i = 0; i < samples.length; i++) {
        const pos = at + 8 + i * step;
        if (format === 3 && bits === 32) samples[i] = buf.readFloatLE(pos);
        else if (bits === 16) samples[i] = buf.readInt16LE(pos) / 32768;
        else throw new Error(`unsupported WAV format ${format}/${bits}: ${path}`);
      }
      return samples;
    }
    at += 8 + size + (size % 2);
  }
  throw new Error(`no data chunk: ${path}`);
}

export function wavBytes(samples) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0, 'latin1');
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVEfmt ', 8, 'latin1');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'latin1');
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768))), 44 + i * 2);
  }
  return buf;
}

export const writeWav = (path, samples) => writeFileSync(path, wavBytes(samples));

/** Exactly `seconds` of audio: the clip repeated as needed, then cut. */
export function repeatTo(samples, seconds) {
  const out = new Float32Array(seconds * 16000);
  for (let i = 0; i < out.length; i += samples.length) {
    out.set(samples.subarray(0, Math.min(samples.length, out.length - i)), i);
  }
  return out;
}
