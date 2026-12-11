// Silero VAD through sherpa-onnx-node: 16 kHz mono samples in, unpadded speech regions out.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { VAD_ID, modelDir } from './paths.mjs';
import { SAMPLE_RATE } from './wav.mjs';

const require = createRequire(import.meta.url);

export const VAD_SETTINGS = Object.freeze({
  threshold: 0.5,
  minSilenceDuration: 0.2, // s; pauses of 500 ms and more are judged by cuts.mjs
  minSpeechDuration: 0.25, // s
  windowSize: 512, // samples
  // sherpa force-splits (threshold 0.9) beyond this. Fluister has its own 28 s rule, so keep it out of the way.
  maxSpeechDuration: 600,
});

export function detectSpeech(samples, { model = join(modelDir(VAD_ID), 'silero_vad.onnx'), ...settings } = {}) {
  const { Vad } = require('sherpa-onnx-node');
  const sileroVad = { model, ...VAD_SETTINGS, ...settings };
  const vad = new Vad({ sileroVad, sampleRate: SAMPLE_RATE, numThreads: 1, debug: false }, 60);
  const regions = [];
  const drain = () => {
    while (!vad.isEmpty()) {
      const segment = vad.front(false); // false: no external buffers (Electron forbids them)
      const startMs = Math.round((segment.start / SAMPLE_RATE) * 1000);
      const endMs = Math.round(((segment.start + segment.samples.length) / SAMPLE_RATE) * 1000);
      regions.push({ startMs, endMs });
      vad.pop();
    }
  };
  // One window per call: sherpa ORs the speech decision over everything passed in one call,
  // so larger chunks (such as the recorder's 100 ms frames) would blur the boundaries.
  const size = sileroVad.windowSize;
  for (let at = 0; at + size <= samples.length; at += size) {
    vad.acceptWaveform(samples.subarray(at, at + size));
    drain();
  }
  const rest = samples.length % size;
  if (rest) vad.acceptWaveform(samples.subarray(samples.length - rest));
  vad.flush();
  drain();
  return regions;
}
