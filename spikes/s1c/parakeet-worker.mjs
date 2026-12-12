// node parakeet-worker.mjs <package dir> <provider> <model dir> <runs>
// Runs in its own process, so each set of DLLs is loaded fresh. Prints one JSON line.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { watchGpu } from './lib/host.mjs';
import { SAMPLES } from './lib/paths.mjs';
import { median, pooledWer, wordErrors } from './lib/text.mjs';
import { readWav } from './lib/wav.mjs';

const [packageDir, provider, modelDir, runs] = process.argv.slice(2);
const { OfflineRecognizer } = createRequire(join(packageDir, 'load.cjs'))('sherpa-onnx-node');
const clips = JSON.parse(readFileSync(join(SAMPLES, 'clips.json'), 'utf8'));

const began = performance.now();
const recognizer = new OfflineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    transducer: {
      encoder: join(modelDir, 'encoder.int8.onnx'),
      decoder: join(modelDir, 'decoder.int8.onnx'),
      joiner: join(modelDir, 'joiner.int8.onnx'),
    },
    tokens: join(modelDir, 'tokens.txt'),
    modelType: 'nemo_transducer',
    numThreads: 4,
    provider,
    debug: false,
  },
});
const result = { loadMs: Math.round(performance.now() - began) };

function transcribe(file) {
  const samples = readWav(join(SAMPLES, file));
  const start = performance.now();
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples, sampleRate: 16000 });
  recognizer.decode(stream);
  const text = recognizer.getResult(stream).text.trim();
  return { ms: Math.round(performance.now() - start), text };
}

result.firstRequestMs = transcribe('jfk-5s.wav').ms;
const gpu = watchGpu(process.pid);
// decode() blocks, so give the watcher a moment to start and let its output be read between calls.
const breathe = () => new Promise((resolve) => setTimeout(resolve, 20));
await new Promise((resolve) => setTimeout(resolve, 2000));
result.latency = {};
for (const file of ['jfk-5s.wav', 'jfk.wav', 'jfk-28s.wav']) {
  const times = [];
  for (let i = 0; i < Number(runs); i++) {
    times.push(transcribe(file).ms);
    await breathe();
  }
  result.latency[file] = { medianMs: median(times), allMs: times };
}
result.clips = [];
for (const clip of clips) {
  const { ms, text } = transcribe(clip.file);
  result.clips.push({ name: clip.name, lang: clip.lang, ms, ...wordErrors(clip.text, text), text });
  await breathe();
}
result.wer = {
  en: pooledWer(result.clips.filter((c) => c.lang === 'en')),
  nl: pooledWer(result.clips.filter((c) => c.lang === 'nl')),
};
result.gpu = gpu.stop();
result.peakMemoryMb = Math.round(process.resourceUsage().maxRSS / 1024);
console.log(JSON.stringify(result));
