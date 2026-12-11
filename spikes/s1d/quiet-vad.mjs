// node quiet-vad.mjs  →  results/quiet-vad.json: what Silero VAD finds when speech gets quieter,
// per model file, threshold and gain, with and without gain normalisation before the VAD.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SPIKE_DIR, VAD_ID, modelDir } from './lib/paths.mjs';
import { SAMPLE_DIR, download, fleursClips, jfkPath } from './lib/samples.mjs';
import { detectSpeech } from './lib/vad.mjs';
import { peakDbfs, readWav16k } from './lib/wav.mjs';

const hf = 'https://huggingface.co/csukuangfj/vad/resolve/fba88cd2e921609e7675c3aaf51e0b9b295da4bc';
const release = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx';
const models = {
  'pinned silero_vad.onnx': join(modelDir(VAD_ID), 'silero_vad.onnx'),
  'release silero_vad.onnx': await download(release, join(SAMPLE_DIR, 'silero_vad-release.onnx')),
  'silero_vad_v5.onnx': await download(`${hf}/silero_vad_v5.onnx`, join(SAMPLE_DIR, 'silero_vad_v5.onnx')),
};
const clips = [['jfk', await jfkPath()], ...(await fleursClips('nl_nl', 10)).slice(0, 4).map((c) => [c.name, c.file])];

const speechMs = (regions) => regions.reduce((sum, r) => sum + r.endMs - r.startMs, 0);
const scale = (samples, gain) => samples.map((s) => Math.max(-1, Math.min(1, s * gain)));
const toPeak = (samples, dbfs) => scale(samples, 10 ** ((dbfs - peakDbfs(samples)) / 20));

const rows = [];
for (const [clip, file] of clips) {
  const original = readWav16k(file);
  for (const targetPeakDbfs of [-3, -10, -20, -30, -40]) {
    const quiet = toPeak(original, targetPeakDbfs);
    for (const [model, path] of Object.entries(models)) {
      for (const threshold of [0.5, 0.2]) {
        const windowSize = 512;
        rows.push({
          clip, targetPeakDbfs, model, threshold,
          speechMs: speechMs(detectSpeech(quiet, { model: path, threshold, windowSize })),
          normalisedSpeechMs: speechMs(detectSpeech(toPeak(quiet, -3), { model: path, threshold, windowSize })),
        });
      }
    }
  }
}
mkdirSync(join(SPIKE_DIR, 'results'), { recursive: true });
writeFileSync(join(SPIKE_DIR, 'results', 'quiet-vad.json'), `${JSON.stringify({ rows }, null, 1)}\n`);

console.log('speech found (ms, summed over clips) by peak level of the recording');
for (const model of Object.keys(models)) {
  for (const threshold of [0.5, 0.2]) {
    const line = [-3, -10, -20, -30, -40].map((p) => {
      const sel = rows.filter((r) => r.model === model && r.threshold === threshold && r.targetPeakDbfs === p);
      return `${p}: ${sel.reduce((n, r) => n + r.speechMs, 0)}`;
    });
    console.log(`${model.padEnd(32)} t=${threshold}  ${line.join('  ')}`);
  }
}
