// node summarize.mjs — prints the report's tables from results/*.json, so every number can be re-derived.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SPIKE_DIR } from './lib/paths.mjs';

const dir = join(SPIKE_DIR, 'results');
const results = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((file) => ({ file, ...JSON.parse(readFileSync(join(dir, file), 'utf8')) }));

const seconds = (r, clip) => (r.latency ? (r.latency[clip].medianMs / 1000).toFixed(1) : '–');
const gpu = (r) => (r.gpu?.gpuSeconds ?? (r.gpu?.maxGpuPercent > 0 ? 'used, not timed' : '–'));

console.log('| File | 5 s | 11 s | 28 s | first (s) | load (s) | WER en | WER nl | GPU s | runs | other CPU % |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of results) {
  console.log(
    `| ${r.file.replace('.json', '')} | ${seconds(r, 'jfk-5s.wav')} | ${seconds(r, 'jfk.wav')} | ${seconds(r, 'jfk-28s.wav')} ` +
      `| ${(r.firstRequestMs / 1000).toFixed(1)} | ${(r.loadMs / 1000).toFixed(1)} | ${r.wer?.en} | ${r.wer?.nl} ` +
      `| ${gpu(r)} | ${r.runs} | ${r.host?.otherCpuPercent} |`,
  );
}
