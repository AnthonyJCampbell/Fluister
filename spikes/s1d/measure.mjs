// node measure.mjs  →  results/measure.json, the raw data behind REPORT.md (public audio only).
// Timings are indicative: the real bench is S1a's, on an otherwise idle machine.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, linkSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { planSegments } from './lib/cuts.mjs';
import { createParakeet } from './lib/parakeet.mjs';
import { DEV_CACHE, PARAKEET_ID, SPIKE_DIR, VAD_ID, modelDir } from './lib/paths.mjs';
import { JFK_TEXT, SAMPLE_DIR, download, fleursClips, jfkPath, writeWav16 } from './lib/samples.mjs';
import { detectSpeech } from './lib/vad.mjs';
import { SAMPLE_RATE, readWav16k } from './lib/wav.mjs';
import { wer, wordErrors } from './lib/wer.mjs';

const out = { when: new Date().toISOString(), cpu: cpus()[0].model, logicalCores: cpus().length, node: process.version };
const run = (file, threads) => JSON.parse(execFileSync(process.execPath, [join(SPIKE_DIR, 'run.mjs'), file, '--threads', String(threads), '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const log = (what) => console.log(`… ${what}`);

const jfk = await jfkPath();
const jfkSamples = readWav16k(jfk);
const repeat = (seconds) => {
  const samples = new Float32Array(seconds * SAMPLE_RATE);
  for (let at = 0; at < samples.length; at += jfkSamples.length) samples.set(jfkSamples.subarray(0, samples.length - at), at);
  return samples;
};

log('threads');
out.threads = [];
for (const threads of [1, 2, 4, 6, 8]) {
  const runs = [1, 2, 3].map(() => run(jfk, threads));
  out.threads.push({ threads, ms: runs.map((r) => r.ms), loadMs: runs.map((r) => r.loadMs), peakMemoryMb: Math.max(...runs.map((r) => r.peakMemoryMb)) });
}

log('memory and time against audio length (4 threads, one process each)');
out.length = [];
for (const seconds of [1, 5, 11, 28, 60, 180]) {
  const file = writeWav16(join(SAMPLE_DIR, `jfk-repeated-${seconds}s.wav`), repeat(seconds));
  const r = run(file, 4);
  const full = Math.floor(seconds / 11); // only whole repeats have a known reference text
  out.length.push({
    seconds, ms: r.ms, peakMemoryMb: r.peakMemoryMb,
    wer: seconds % 11 === 0 || seconds >= 55 ? wer(Array(full).fill(JFK_TEXT).join(' '), r.text) : null,
    wordsOut: r.text.split(/\s+/).filter(Boolean).length,
  });
}

log('public Dutch speech samples: FLEURS');
const parakeet = createParakeet({ threads: 4 });
out.fleurs = {};
let dutch = [];
for (const config of ['nl_nl']) { // the rows API refuses en_us (scan size limit); English is covered by jfk.wav
  const clips = await fleursClips(config, 10);
  if (config === 'nl_nl') dutch = clips;
  let errors = 0;
  let total = 0;
  const rows = clips.map((clip) => {
    const samples = readWav16k(clip.file);
    const r = parakeet.transcribe(samples);
    const e = wordErrors(clip.text, r.text);
    errors += e.errors;
    total += e.words;
    return { name: clip.name, id: clip.id, audioMs: Math.round(samples.length / 16), ms: r.ms, language: r.language, errors: e.errors, words: e.words, reference: clip.text, text: r.text };
  });
  out.fleurs[config] = { clips: rows.length, wer: Number((errors / total).toFixed(3)), rows };
}

log('short Dutch openings (does a short clip come out in the wrong language?)');
out.shortDutch = dutch.map((clip) => {
  const samples = readWav16k(clip.file);
  const regions = detectSpeech(samples);
  const start = Math.max(0, ((regions[0]?.startMs ?? 0) - 200) * 16);
  return { name: clip.name, seconds: 1.5, text: parakeet.transcribe(samples.slice(start, start + 1.5 * SAMPLE_RATE)).text };
});

log('can a language be forced?');
const german = await download(
  'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/ed5d745623472f97cfc2e6c2916ee248798fc5a8/test_wavs/de.wav',
  join(SAMPLE_DIR, 'parakeet-de.wav'),
);
out.forceLanguage = [['jfk (en)', jfk], ['fleurs nl_nl-0', dutch[0].file], ['model repo de.wav', german]].map(([name, file]) => {
  const samples = readWav16k(file);
  const plain = parakeet.transcribe(samples);
  const forced = ['en', 'nl', 'fr'].map((language) => {
    const r = parakeet.transcribe(samples, { language });
    return { option: language, sameText: r.text === plain.text, reported: r.language };
  });
  return { name, text: plain.text, reported: plain.language, forced };
});

log('silence and noise');
const noise = (dbfs) => {
  let seed = 1;
  const peak = 10 ** (dbfs / 20);
  return Float32Array.from({ length: 10 * SAMPLE_RATE }, () => {
    seed = (seed * 48271) % 2147483647;
    return ((seed / 2147483647) * 2 - 1) * peak;
  });
};
out.silence = [['digital silence', new Float32Array(10 * SAMPLE_RATE)], ['noise -60 dBFS', noise(-60)], ['noise -40 dBFS', noise(-40)], ['noise -20 dBFS', noise(-20)]]
  .map(([name, samples]) => ({ name, vadRegions: detectSpeech(samples).length, text: parakeet.transcribe(samples).text }));

log('quiet speech');
out.quiet = [0, -20, -30, -40, -50].map((gainDb) => {
  const samples = jfkSamples.map((s) => s * 10 ** (gainDb / 20));
  const r = parakeet.transcribe(samples);
  return { gainDb, wer: wer(JFK_TEXT, r.text), vadRegions: detectSpeech(samples), text: r.text };
});

log('the sherpa-onnx release asset of Silero against the pinned file');
const releaseVad = await download(
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx',
  join(SAMPLE_DIR, 'silero_vad-release.onnx'),
);
out.vadFiles = [['jfk', jfk], ...dutch.slice(0, 5).map((c) => [c.name, c.file])].map(([name, file]) => {
  const samples = readWav16k(file);
  return { name, pinned: detectSpeech(samples), release: detectSpeech(samples, { model: releaseVad }) };
});

log('cut points of two long recordings');
const gap = new Float32Array(3 * SAMPLE_RATE);
const parts = dutch.slice(0, 6).flatMap((c) => [readWav16k(c.file), gap]);
const joined = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
parts.reduce((at, p) => (joined.set(p, at), at + p.length), 0);
writeWav16(join(SAMPLE_DIR, 'nl-pauses.wav'), joined);
const timed = (samples) => {
  const began = performance.now();
  const regions = detectSpeech(samples);
  const vadMs = Math.round(performance.now() - began);
  const segments = planSegments(regions, samples);
  return { audioMs: Math.round(samples.length / 16), vadMs, segments };
};
out.cuts = { dutchWithPauses: timed(joined), jfkRepeated60s: timed(repeat(60)) };

log('model folder with non-ASCII characters');
const odd = join(DEV_CACHE, 'tmp-s1d', 'Zoë ünï');
rmSync(odd, { recursive: true, force: true });
mkdirSync(odd, { recursive: true });
for (const name of ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt']) linkSync(join(modelDir(PARAKEET_ID), name), join(odd, name));
copyFileSync(join(modelDir(VAD_ID), 'silero_vad.onnx'), join(odd, 'silero_vad.onnx'));
const child = (code) => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: SPIKE_DIR, encoding: 'utf8', env: { ...process.env, ODD: odd, JFK: jfk } });
  return { exit: r.status, stdout: r.stdout.trim(), stderrLines: r.stderr.trim().split('\n').filter(Boolean).length };
};
out.nonAscii = {
  parakeet: child("import {createParakeet} from './lib/parakeet.mjs'; import {readWav16k} from './lib/wav.mjs'; console.log(createParakeet({dir: process.env.ODD}).transcribe(readWav16k(process.env.JFK)).text)"),
  vad: child("import {detectSpeech} from './lib/vad.mjs'; import {readWav16k} from './lib/wav.mjs'; import {join} from 'node:path'; console.log(detectSpeech(readWav16k(process.env.JFK), {model: join(process.env.ODD, 'silero_vad.onnx')}).length)"),
};
rmSync(join(DEV_CACHE, 'tmp-s1d'), { recursive: true, force: true });

mkdirSync(join(SPIKE_DIR, 'results'), { recursive: true });
writeFileSync(join(SPIKE_DIR, 'results', 'measure.json'), `${JSON.stringify(out, null, 1)}\n`);
console.log('results/measure.json written');
