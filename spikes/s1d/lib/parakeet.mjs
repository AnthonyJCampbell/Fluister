// Parakeet TDT 0.6B v3 int8 through sherpa-onnx-node. Load once, transcribe many times (warm),
// so S1a's bench can import this and time only the decoding.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { PARAKEET_ID, modelDir } from './paths.mjs';
import { SAMPLE_RATE } from './wav.mjs';

const require = createRequire(import.meta.url);

export function createParakeet({ threads = 4, dir = modelDir(PARAKEET_ID) } = {}) {
  const { OfflineRecognizer } = require('sherpa-onnx-node');
  const began = performance.now();
  const recognizer = new OfflineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: join(dir, 'encoder.int8.onnx'),
        decoder: join(dir, 'decoder.int8.onnx'),
        joiner: join(dir, 'joiner.int8.onnx'),
      },
      tokens: join(dir, 'tokens.txt'),
      modelType: 'nemo_transducer',
      numThreads: threads,
      provider: 'cpu',
      debug: false,
    },
  });
  const loadMs = Math.round(performance.now() - began);

  return {
    loadMs,
    /** @param {Float32Array} samples 16 kHz mono. `streamOptions` is only for the language probe. */
    transcribe(samples, streamOptions = {}) {
      const start = performance.now();
      const stream = recognizer.createStream();
      for (const [key, value] of Object.entries(streamOptions)) stream.setOption(key, value);
      stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
      recognizer.decode(stream);
      const result = recognizer.getResult(stream);
      return {
        text: result.text.trim(),
        language: result.lang || null, // this model reports none
        ms: Math.round(performance.now() - start),
      };
    },
  };
}

/** Peak working set of this process so far, in MB. */
export const peakMemoryMb = () => Math.round(process.resourceUsage().maxRSS / 1024);
