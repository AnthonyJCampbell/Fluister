// Runs inside an Electron utilityProcess: load VAD and Parakeet once, use them, report to the parent.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createParakeet, peakMemoryMb } from '../lib/parakeet.mjs';
import { VAD_ID, modelDir } from '../lib/paths.mjs';
import { VAD_SETTINGS, detectSpeech } from '../lib/vad.mjs';
import { readWav16k } from '../lib/wav.mjs';

const require = createRequire(import.meta.url);

/** Does this runtime accept sherpa's default "external buffer" results? Electron's memory cage may not. */
function externalBuffers(samples) {
  const { Vad } = require('sherpa-onnx-node');
  const sileroVad = { model: join(modelDir(VAD_ID), 'silero_vad.onnx'), ...VAD_SETTINGS };
  const vad = new Vad({ sileroVad, sampleRate: 16000, numThreads: 1, debug: false }, 60);
  for (let at = 0; at + 512 <= samples.length; at += 512) vad.acceptWaveform(samples.subarray(at, at + 512));
  vad.flush();
  try {
    vad.front(true);
    return 'accepted';
  } catch (error) {
    return `refused: ${error.message}`;
  }
}

try {
  const samples = readWav16k(process.argv[2]);
  const regions = detectSpeech(samples);
  const parakeet = createParakeet({ threads: 4 });
  const result = parakeet.transcribe(samples);
  process.parentPort.postMessage({
    ok: true,
    electron: process.versions.electron,
    node: process.versions.node,
    processType: process.type,
    vadRegions: regions.length,
    text: result.text,
    ms: result.ms,
    loadMs: parakeet.loadMs,
    peakMemoryMb: peakMemoryMb(),
    externalBuffers: externalBuffers(samples),
  });
} catch (error) {
  process.parentPort.postMessage({ ok: false, error: `${error.name}: ${error.message}` });
}
