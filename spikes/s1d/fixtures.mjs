// node fixtures.mjs  →  both scripts on jfk.wav and the private fixtures (SPEC §8.3), results/fixtures.json.
// Missing private recordings are reported as ENVIRONMENT-SKIPPED, never as passed.
// Their transcripts are printed here but not stored: the repository is public.
// Each clip is decoded twice: whole (run.mjs) and per live segment.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRIVATE_FIXTURES, SPIKE_DIR } from './lib/paths.mjs';
import { createParakeet } from './lib/parakeet.mjs';
import { JFK_TEXT, jfkPath } from './lib/samples.mjs';
import { peakDbfs, readWav16k } from './lib/wav.mjs';
import { wer } from './lib/wer.mjs';

// The texts of SPEC §8.3a.
const EN_30 = "This morning I took the half past eight train. It was delayed, so I had a coffee on the platform and read my email. After that I walked to the office. It was raining a little, but that didn't matter. At ten I had a meeting about the planning for next week.";
const SCRIPTS = {
  'en-5s': 'Please send the quarterly report to Maria before Friday, thanks.',
  'nl-5s': 'Ik heb één idee voor het café, en twee ideeën voor de demo.',
  'en-30s': EN_30,
  'nl-30s': 'Vanochtend heb ik de trein van half negen genomen. Hij was vertraagd, dus ik heb op het perron een kop koffie gedronken en mijn e-mail gelezen. Daarna ben ik naar kantoor gelopen. Het regende een beetje, maar dat maakte niet uit. Om tien uur had ik een overleg over de planning voor volgende week.',
  'en-70s-pauses': `${EN_30} The meeting ran long. We agreed to move the launch by one week and to test the new version with five customers first. In the afternoon I wrote the summary, sent it to the team, and booked a room for Thursday at two. Send me a message if anything changes.`,
  'silence-10s': '',
};

const node = (script, file) => JSON.parse(execFileSync(process.execPath, [join(SPIKE_DIR, script), file, '--json'], { encoding: 'utf8' }));

const clips = [
  { name: 'jfk', file: await jfkPath(), text: JFK_TEXT, private: false },
  ...Object.entries(SCRIPTS).map(([name, text]) => ({ name, file: join(PRIVATE_FIXTURES, `${name}.wav`), text, private: true })),
];

const results = clips.map((clip) => {
  if (!existsSync(clip.file)) {
    console.log(`${clip.name}: ENVIRONMENT-SKIPPED (no ${clip.name}.wav)`);
    return { name: clip.name, status: 'ENVIRONMENT-SKIPPED' };
  }
  const asr = node('run.mjs', clip.file);
  const vad = node('vad.mjs', clip.file);
  const score = wer(clip.text, asr.text);
  console.log(`${clip.name}: WER ${score}, ${asr.ms} ms, cuts at [${vad.cutsMs.join(', ')}] ms\n  ${asr.text}`);
  return {
    name: clip.name, status: 'ran', audioMs: asr.audioMs, ms: asr.ms, loadMs: asr.loadMs, peakMemoryMb: asr.peakMemoryMb, wer: score,
    cutsMs: vad.cutsMs, segments: vad.segments, regions: vad.regions,
    ...(clip.private ? {} : { text: asr.text }),
  };
});

// The same recordings decoded segment by segment, as live segmentation (§4.4.2) would send them.
// Compared with the whole-file run above, this shows what one long decode loses.
const parakeet = createParakeet({ threads: 4 });
for (const [i, clip] of clips.entries()) {
  const result = results[i];
  if (result.status !== 'ran') continue;
  const samples = readWav16k(clip.file);
  const parts = result.segments.map((s) => parakeet.transcribe(samples.slice(s.startMs * 16, s.endMs * 16)));
  const text = parts.map((p) => p.text).filter(Boolean).join(' ');
  result.peakDbfs = Number(peakDbfs(samples).toFixed(1));
  result.segmented = { wer: wer(clip.text, text), ms: parts.map((p) => p.ms), ...(clip.private ? {} : { text }) };
  console.log(`${clip.name} in ${parts.length} segments: WER ${result.segmented.wer}, peak ${result.peakDbfs} dBFS\n  ${text}`);
}

mkdirSync(join(SPIKE_DIR, 'results'), { recursive: true });
writeFileSync(join(SPIKE_DIR, 'results', 'fixtures.json'), `${JSON.stringify({ when: new Date().toISOString(), results }, null, 1)}\n`);
