// node run.mjs <wav> [--threads N] [--json]
// Prints the text Parakeet hears, the detected language and the milliseconds it took.
import { parseArgs } from 'node:util';
import { createParakeet, peakMemoryMb } from './lib/parakeet.mjs';
import { SAMPLE_RATE, readWav16k } from './lib/wav.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { threads: { type: 'string', default: '4' }, json: { type: 'boolean', default: false } },
});
const threads = Number(values.threads);
if (positionals.length !== 1 || !Number.isInteger(threads) || threads < 1) {
  console.error('usage: node run.mjs <wav> [--threads N] [--json]');
  process.exit(2);
}

const samples = readWav16k(positionals[0]);
const parakeet = createParakeet({ threads });
const result = parakeet.transcribe(samples);
const audioMs = Math.round((samples.length / SAMPLE_RATE) * 1000);
const report = {
  ...result,
  audioMs,
  rtf: Number((result.ms / audioMs).toFixed(3)),
  loadMs: parakeet.loadMs,
  threads,
  peakMemoryMb: peakMemoryMb(),
};

if (values.json) {
  console.log(JSON.stringify(report));
} else {
  console.log(`text:     ${report.text}`);
  console.log(`language: ${report.language ?? 'not reported'}`);
  console.log(`ms:       ${report.ms} (audio ${audioMs} ms, load ${report.loadMs} ms, peak ${report.peakMemoryMb} MB)`);
}
