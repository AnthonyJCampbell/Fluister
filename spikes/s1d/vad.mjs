// node vad.mjs <wav> [--min-pause 500] [--min-speech 3000] [--json]
// Prints where SPEC §4.4.2 would cut this recording during live segmentation.
import { parseArgs } from 'node:util';
import { DEFAULTS, planSegments } from './lib/cuts.mjs';
import { detectSpeech } from './lib/vad.mjs';
import { SAMPLE_RATE, readWav16k } from './lib/wav.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'min-pause': { type: 'string', default: String(DEFAULTS.minPauseMs) },
    'min-speech': { type: 'string', default: String(DEFAULTS.minSpeechMs) },
    json: { type: 'boolean', default: false },
  },
});
const minPauseMs = Number(values['min-pause']);
const minSpeechMs = Number(values['min-speech']);
if (positionals.length !== 1 || !(minPauseMs >= 0) || !(minSpeechMs >= 0)) {
  console.error('usage: node vad.mjs <wav> [--min-pause 500] [--min-speech 3000] [--json]');
  process.exit(2);
}

const samples = readWav16k(positionals[0]);
const regions = detectSpeech(samples);
const segments = planSegments(regions, samples, { minPauseMs, minSpeechMs });
const audioMs = Math.round((samples.length / SAMPLE_RATE) * 1000);
// A cut point is the end of a segment that was closed while the recording was still running.
const cutsMs = segments.filter((s) => s.reason !== 'end').map((s) => s.endMs);

if (values.json) {
  console.log(JSON.stringify({ audioMs, minPauseMs, minSpeechMs, cutsMs, segments, regions }));
} else {
  console.log(`audio ${audioMs} ms, ${regions.length} speech regions, ${cutsMs.length} cuts`);
  for (const s of segments) {
    console.log(`  ${String(s.startMs).padStart(7)} – ${String(s.endMs).padStart(7)} ms  ${s.reason.padEnd(10)} speech ${s.speechMs} ms, known at ${s.decidedAtMs} ms`);
  }
}
