// WAV in and out. Reads PCM 16/24/32-bit and float32, any rate and channel count, and returns 16 kHz mono Int16
// (Sound Recorder may save 48 kHz stereo). Writes 16 kHz mono 16-bit WAV bytes for whisper-server and whisper-cli.
import { readFileSync } from 'node:fs';

export const SAMPLE_RATE = 16000;

export function parseWav(buf) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tag = (at) => String.fromCharCode(buf[at], buf[at + 1], buf[at + 2], buf[at + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a RIFF/WAVE file');
  let fmt = null;
  let data = null;
  for (let at = 12; at + 8 <= buf.length;) {
    const id = tag(at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ') {
      let format = view.getUint16(body, true);
      if (format === 0xfffe) format = view.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE sub-format
      fmt = { format, channels: view.getUint16(body + 2, true), rate: view.getUint32(body + 4, true), bits: view.getUint16(body + 14, true) };
    } else if (id === 'data') {
      data = { at: body, size: Math.min(size, buf.length - body) };
    }
    at = body + size + (size % 2);
  }
  if (!fmt || !data) throw new Error('WAV without fmt or data chunk');
  if (!((fmt.format === 1 && [16, 24, 32].includes(fmt.bits)) || (fmt.format === 3 && fmt.bits === 32))) {
    throw new Error(`unsupported WAV encoding (format ${fmt.format}, ${fmt.bits} bit)`);
  }
  const bytes = fmt.bits / 8;
  const frames = Math.floor(data.size / (bytes * fmt.channels));
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (let c = 0; c < fmt.channels; c += 1) {
      const p = data.at + (i * fmt.channels + c) * bytes;
      if (fmt.format === 3) sum += view.getFloat32(p, true);
      else if (fmt.bits === 16) sum += view.getInt16(p, true) / 32768;
      else if (fmt.bits === 24) sum += ((view.getUint8(p) | (view.getUint8(p + 1) << 8) | (view.getInt8(p + 2) << 16))) / 8388608;
      else sum += view.getInt32(p, true) / 2147483648;
    }
    mono[i] = sum / fmt.channels;
  }
  return { rate: fmt.rate, samples: mono };
}

/** Linear-interpolation resampler; good enough for speech going into a 16 kHz recogniser. */
export function resample(samples, from, to = SAMPLE_RATE) {
  if (from === to) return samples;
  const length = Math.floor((samples.length * to) / from);
  const out = new Float32Array(length);
  const step = from / to;
  for (let i = 0; i < length; i += 1) {
    const x = i * step;
    const i0 = Math.floor(x);
    const i1 = Math.min(i0 + 1, samples.length - 1);
    out[i] = samples[i0] + (samples[i1] - samples[i0]) * (x - i0);
  }
  return out;
}

export function toInt16(float) {
  const out = new Int16Array(float.length);
  for (let i = 0; i < float.length; i += 1) out[i] = Math.max(-32768, Math.min(32767, Math.round(float[i] * 32767)));
  return out;
}

export const toFloat32 = (int16) => Float32Array.from(int16, (s) => s / 32768);

/** 16 kHz mono Int16 from any supported WAV file. */
export function readWav16k(path) {
  const { rate, samples } = parseWav(readFileSync(path));
  return toInt16(resample(samples, rate));
}

export function encodeWav(int16, rate = SAMPLE_RATE) {
  const buf = Buffer.alloc(44 + int16.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + int16.length * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(int16.length * 2, 40);
  Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength).copy(buf, 44);
  return buf;
}

export const durationMs = (int16) => Math.round((int16.length / SAMPLE_RATE) * 1000);

export function peakDbfs(int16) {
  let peak = 0;
  for (const s of int16) peak = Math.max(peak, Math.abs(s));
  return peak === 0 ? -Infinity : 20 * Math.log10(peak / 32768);
}
