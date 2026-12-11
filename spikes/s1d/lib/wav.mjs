// Reads a WAV file into 16 kHz mono float samples. Handles what Windows recorders write:
// 16/24/32-bit PCM or float, any channel count and sample rate, WAVE_FORMAT_EXTENSIBLE.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const SAMPLE_RATE = 16000;

export function decodeWav(buf) {
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error('not a WAV file (convert m4a/mp3 recordings to WAV first)');
  }
  let fmt = null;
  let data = null;
  for (let at = 12; at + 8 <= buf.length;) {
    const id = buf.toString('latin1', at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    const body = buf.subarray(at + 8, Math.min(buf.length, at + 8 + size));
    if (id === 'fmt ') {
      let format = body.readUInt16LE(0);
      if (format === 0xfffe && body.length >= 26) format = body.readUInt16LE(24); // extensible: real format
      fmt = { format, channels: body.readUInt16LE(2), sampleRate: body.readUInt32LE(4), bits: body.readUInt16LE(14) };
    } else if (id === 'data') {
      data = body;
    }
    at += 8 + size + (size % 2);
  }
  if (!fmt || !data) throw new Error('WAV file has no fmt or data chunk');

  const { format, channels, sampleRate, bits } = fmt;
  const bytes = bits / 8;
  const read = format === 3 && bits === 32 ? (i) => data.readFloatLE(i)
    : format === 1 && bits === 16 ? (i) => data.readInt16LE(i) / 32768
      : format === 1 && bits === 24 ? (i) => data.readIntLE(i, 3) / 8388608
        : format === 1 && bits === 32 ? (i) => data.readInt32LE(i) / 2147483648
          : null;
  if (!read || !channels) throw new Error(`unsupported WAV format ${format}, ${bits}-bit`);

  const frames = Math.floor(data.length / (bytes * channels));
  const samples = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += read((f * channels + c) * bytes);
    samples[f] = sum / channels;
  }
  return { samples, sampleRate };
}

function resample(samples, from) {
  const { LinearResampler } = require('sherpa-onnx-node');
  const resampler = new LinearResampler(from, SAMPLE_RATE);
  // `false`: no external buffers, which Electron does not allow.
  return Float32Array.from(resampler.resample(samples, true, false));
}

export function readWav16k(path) {
  const { samples, sampleRate } = decodeWav(readFileSync(path));
  return sampleRate === SAMPLE_RATE ? samples : resample(samples, sampleRate);
}

export const peakDbfs = (samples) => {
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  return peak === 0 ? -Infinity : 20 * Math.log10(peak);
};
