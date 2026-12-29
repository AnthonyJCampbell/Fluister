// See README.md. Usage: node spikes/d39/measure.mjs <syn|en|nl|think> <minSpeechMs>
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PRIVATE_FIXTURES } from '../s1a/lib/paths.mjs';
import { fleursClips, loadManifest, locate } from '../s1a/lib/fixtures.mjs';
import { readWav16k, toFloat32 } from '../s1a/lib/wav.mjs';
import { clips as synthetic } from './clips.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..', '..', 'app');
const MODELS = process.env.FLUISTER_MODELS ?? join(process.env.LOCALAPPDATA, 'Programs', 'Fluister', 'resources', 'models');
const WORK = join(tmpdir(), 'fluister-d39');
const [set = 'syn', minSpeech = '3000'] = process.argv.slice(2);
mkdirSync(WORK, { recursive: true });

// ---- the app's own code, bundled ----
const { rolldown } = await import(pathToFileURL(join(APP, 'node_modules', 'rolldown', 'dist', 'index.mjs')).href);
const src = (p) => JSON.stringify(join(APP, 'packages', p).replaceAll('\\', '/'));
writeFileSync(
  join(WORK, 'entry.ts'),
  `export { createTranscriber } from ${src('core/src/transcribe/index')};
export { filterTranscript } from ${src('core/src/text/filter/index')};
export { format } from ${src('core/src/text/format/index')};
export { joinPieces } from ${src('core/src/text/tidy/index')};
export { writeNumbers } from ${src('core/src/text/numbers/index')};
export { SherpaVad } from ${src('engines/src/vad/sherpa-vad')};
`,
);
const bundle = await rolldown({ input: join(WORK, 'entry.ts'), platform: 'node' });
await bundle.write({ file: join(WORK, 'app.mjs'), format: 'esm' });
const app = await import(pathToFileURL(join(WORK, 'app.mjs')).href);

// ---- the engine ----
const sherpa = createRequire(join(APP, 'packages', 'desktop', 'package.json'))('sherpa-onnx-node');
const parakeet = (f) => join(MODELS, 'parakeet-tdt-0.6b-v3-int8', f);
const recognizer = new sherpa.OfflineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    transducer: {
      encoder: parakeet('encoder.int8.onnx'),
      decoder: parakeet('decoder.int8.onnx'),
      joiner: parakeet('joiner.int8.onnx'),
    },
    tokens: parakeet('tokens.txt'),
    modelType: 'nemo_transducer',
    numThreads: 4,
    provider: 'cpu',
    debug: false,
  },
});
function decode(samples) {
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples: toFloat32(samples), sampleRate: 16000 });
  recognizer.decode(stream);
  return recognizer.getResult(stream).text.trim();
}

// ---- the clips ----
let seed = 11;
const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const roomTone = (ms) => Int16Array.from({ length: ms * 16 }, () => Math.round((random() - 0.5) * 30));
function concat(parts) {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
/** Inserts a pause of 1.5–4 s at the quietest 100 ms between 2.5 and 4.5 s after the last one. */
function hesitate(x) {
  const parts = [];
  let at = 0;
  while (x.length - at > 5 * 16000) {
    let best = Infinity;
    let cut = at;
    for (let p = at + 2.5 * 16000; p < at + 4.5 * 16000; p += 160) {
      let energy = 0;
      for (let k = 0; k < 1600; k++) energy += x[p + k] ** 2;
      if (energy < best) [best, cut] = [energy, p + 800];
    }
    parts.push(x.subarray(at, cut), roomTone(Math.round(1500 + random() * 2500)));
    at = cut;
  }
  return concat([...parts, x.subarray(at)]);
}
function fixture(id) {
  const clip = loadManifest().clips.find((c) => c.id === id);
  const found = clip === undefined ? {} : locate(clip);
  if (found.path === undefined) {
    console.log(`missing: ${id}`);
    return [];
  }
  return [{ id, text: clip.text, samples: hesitate(readWav16k(found.path)) }];
}
function syntheticClips() {
  if (!synthetic.every((c) => existsSync(join(WORK, `${c.id}.wav`)))) {
    for (const c of synthetic) {
      const body = c.text.replace(/<[ms]:(\d+)>/g, '<break time="$1ms"/>');
      writeFileSync(
        join(WORK, `${c.id}.ssml`),
        `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US"><voice name="${c.voice}">${body}</voice></speak>`,
      );
    }
    spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'make-clips.ps1'), '-Dir', WORK]);
  }
  return synthetic.map((c) => ({
    id: c.id,
    text: c.text.replace(/\s*<[ms]:\d+>\s*/g, ' ').replace(/\b(I|and) \1\b/g, '$1'),
    samples: readWav16k(join(WORK, `${c.id}.wav`)).map((v) => v + Math.round((random() - 0.5) * 30)),
  }));
}
function dutchClips() {
  const fleurs = fleursClips(8).slice(1);
  const groups = [fleurs.slice(0, 4), fleurs.slice(4)].filter((g) => g.length > 0);
  return [
    ...fixture('nl-30s'),
    ...groups.map((g, i) => ({
      id: `fleurs-${i}`,
      text: g.map((c) => c.text).join(' '),
      samples: concat(g.flatMap((c) => [hesitate(readWav16k(c.path)), roomTone(1200)])),
    })),
  ];
}
const thinking = () =>
  ['think-en', 'think-nl'].flatMap((id) => {
    const path = join(PRIVATE_FIXTURES, `${id}.wav`);
    if (existsSync(path)) return [{ id, text: null, samples: readWav16k(path) }];
    console.log(`missing: ${id}.wav`);
    return [];
  });
const clips = {
  syn: syntheticClips,
  en: () => [...fixture('en-30s'), ...fixture('en-70s-pauses')],
  nl: dutchClips,
  think: thinking,
}[set]();

// ---- scoring: words aligned by edit distance; fillers are counted apart ----
const bare = (w) =>
  w
    .normalize('NFC')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}']+$/gu, '')
    .toLowerCase();
const isFiller = (w) => /^(um+|uh+m?|eh+m?)$/.test(bare(w));
const ends = (w) => /[.!?…]$/.test(w);
function score(expected, actual) {
  const ref = expected.split(/\s+/).filter((w) => bare(w) !== '' && !isFiller(w));
  const all = actual.split(/\s+/).filter((w) => bare(w) !== '');
  const hyp = all.filter((w) => !isFiller(w));
  const same = (i, j) => bare(ref[i - 1]) === bare(hyp[j - 1]);
  const d = Array.from({ length: ref.length + 1 }, (_, i) => Array.from({ length: hyp.length + 1 }, (_v, j) => i + j));
  for (let i = 1; i <= ref.length; i++)
    for (let j = 1; j <= hyp.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (same(i, j) ? 0 : 1));
  const out = {
    words: ref.length,
    wordErrors: d[ref.length][hyp.length],
    dropped: 0,
    fillers: all.length - hyp.length,
    wrongStops: 0,
    wrongCapitals: 0,
    missingStops: 0,
  };
  let i = ref.length;
  let j = hyp.length;
  while (i > 0 && j > 0) {
    if (d[i][j] === d[i - 1][j - 1] + (same(i, j) ? 0 : 1)) {
      if (same(i, j)) {
        if (ends(hyp[j - 1]) && !ends(ref[i - 1])) out.wrongStops++;
        if (!ends(hyp[j - 1]) && ends(ref[i - 1])) out.missingStops++;
        const inside = j === 1 || !ends(hyp[j - 2]);
        if (inside && /^\p{Lu}/u.test(hyp[j - 1]) && /^\p{Ll}/u.test(ref[i - 1])) out.wrongCapitals++;
      }
      i--;
      j--;
    } else if (d[i][j] === d[i - 1][j] + 1) {
      i--;
      out.dropped++;
    } else j--;
  }
  out.dropped += i;
  return out;
}

// ---- run ----
const textSettings = { format: true, spokenCommands: true, trailingSpace: false, spokenPunctuation: false };
const totals = {};
const waits = [];
for (const clip of clips) {
  let pushed = 0;
  let text = '';
  let pieces = '';
  const jobs = [];
  const engine = {
    id: 'parakeet',
    async transcribe(audio) {
      jobs.push({ at: pushed / 16, ms: 30 + (0.125 * audio.samples.length) / 16 });
      const said = decode(audio.samples);
      return { ok: true, value: { language: '', speechMs: null, segments: said === '' ? [] : [{ text: said }] } };
    },
  };
  const transcriber = app.createTranscriber({
    engine,
    vad: new app.SherpaVad({ sherpa, model: join(MODELS, 'silero-vad', 'silero_vad.onnx') }),
    clock: {
      now: () => Date.now(),
      setTimeout: (fn, ms) => {
        const h = setTimeout(fn, ms);
        return () => clearTimeout(h);
      },
    },
    logger: { event() {}, error: (_code, err) => console.error(err) },
    model: () => ({ id: 'parakeet', rtf: 0.13 }),
    autoFallback: () => 'en',
    params: { liveMinSpeechMs: Number(minSpeech) },
    filter: (input) => {
      // What the engine wrote, with the pause (s) at each cut.
      pieces = input.segments
        .map((seg, i) => (i === 0 ? seg.text : `¦${((input.pausesMs[i] ?? 0) / 1000).toFixed(1)}¦ ${seg.text}`))
        .join(' ');
      text = app.filterTranscript({ language: '', speechMs: input.speechMs, segments: input.segments }, input.audioMs, (kept) =>
        app.joinPieces(
          kept.map((k) => ({ text: k.text, pauseMs: input.pausesMs[k.index] })),
          { tidy: true, paragraphs: true },
        ),
      );
      return { text, segmentsDropped: 0 };
    },
  });
  transcriber.begin('d', { language: 'en', quality: 'fast', live: true });
  await new Promise((r) => setTimeout(r, 200)); // the VAD loads
  for (let i = 0; i < clip.samples.length; i += 1600) {
    pushed = Math.min(clip.samples.length, i + 1600);
    transcriber.push(clip.samples.slice(i, i + 1600));
    await new Promise((r) => setImmediate(r));
  }
  await transcriber.finish(new AbortController().signal);
  let clock = 0;
  for (const j of jobs) clock = Math.max(clock, j.at) + j.ms;
  waits.push(Math.max(0, Math.round(clock - clip.samples.length / 16)));
  const written = app.format(app.writeNumbers(text), textSettings);
  if (clip.text === null) console.log(`[${clip.id}] engine, ${Math.round(clip.samples.length / 16000)} s of audio\n${pieces}\n`);
  console.log(`[${clip.id}] ${jobs.length} segments\n${written}\n`);
  if (clip.text !== null)
    for (const [k, v] of Object.entries(score(clip.text, written))) totals[k] = (totals[k] ?? 0) + v;
}
console.log(`${set}, min speech ${minSpeech} ms; wait after release (estimate) ${waits.join(' / ')} ms`);
console.log(JSON.stringify(totals));
process.exit(0); // sherpa keeps the process alive
