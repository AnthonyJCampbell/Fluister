// node checks.mjs [--model base-q5_1] [--only name,...]
// Every S1a check that is not a timing (SLICES.md S1a "Prep"). Writes results/checks.json.
// Public clips only by default (jfk, S1d's FLEURS Dutch clips); private fixtures are used when present,
// and their transcripts are never written (only booleans and languages).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { WHISPER_MODELS } from './fetch-models.mjs';
import { parakeetCandidate } from './lib/engines.mjs';
import { fleursClips, loadManifest, locate } from './lib/fixtures.mjs';
import { DEV_CACHE, RESULTS_DIR, SCRATCH, engineDir, whisperModelPath } from './lib/paths.mjs';
import { readWav16k, encodeWav } from './lib/wav.mjs';
import { wer } from './lib/wer.mjs';
import { cleanEnv, cliArgs, joinText, parseVerboseJson, runCli, startServer } from './lib/whisper.mjs';

const { values } = parseArgs({ options: { model: { type: 'string', default: 'base-q5_1' }, only: { type: 'string' } } });
const { tag } = JSON.parse(readFileSync(join(RESULTS_DIR, 'engine.json'), 'utf8'));
const exeDir = join(engineDir(tag, 'cpu'), 'Release');
const modelFile = WHISPER_MODELS[values.model];
const model = whisperModelPath(modelFile);
const samplesDir = join(DEV_CACHE, 'samples-s1d');
const jfk = readWav16k(join(samplesDir, 'jfk.wav'));
const fleurs = fleursClips(10).map((c) => ({ ...c, samples: readWav16k(c.path) }));
const privateClip = (id) => {
  const clip = loadManifest().clips.find((c) => c.id === id);
  const where = clip && locate(clip);
  return where?.path ? { ...clip, samples: readWav16k(where.path) } : null;
};
const nonAscii = (s) => [...new Set([...s].filter((ch) => ch.charCodeAt(0) > 127))].join('');
const results = { tag, model: values.model, ranAt: new Date().toISOString() };
const want = (name) => !values.only || values.only.split(',').includes(name);

async function withServer(fn, extra = []) {
  const server = await startServer({ exeDir, model, extra });
  try { return await fn(server); } finally { await server.stop(); }
}

async function cliJson(int16, { language, extra = [], dir = null }) {
  const work = dir ?? join(SCRATCH, `check-${Date.now()}`);
  mkdirSync(work, { recursive: true });
  try {
    const wavPath = join(work, 'audio.wav');
    writeFileSync(wavPath, encodeWav(int16));
    const outBase = join(work, 'out');
    const r = await runCli({ exeDir, args: cliArgs({ model, threads: 4, language, quality: 'fast', audioCtx: 0, wavPath, outBase, extra }) });
    const json = existsSync(`${outBase}.json`) ? JSON.parse(readFileSync(`${outBase}.json`, 'utf8')) : null;
    return { ...r, json };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// 1. -pp progress format (cli prints to stderr; the server prints to its own log, not to the client).
if (want('progress')) {
  const long = readWav16k(join(samplesDir, 'jfk-repeated-60s.wav'));
  const r = await cliJson(long, { language: 'en', extra: ['-pp'] });
  const lines = r.stderr.toString().split(/\r?\n/).filter((l) => /progress\s*=/.test(l));
  const server = await withServer(async (s) => { await s.transcribe(long, { language: 'en' }); return s.log(); }, ['-pp']);
  results.progress = {
    cliStream: 'stderr', cliExample: lines[0] ?? null, cliRegex: 'progress\\s*=\\s*(\\d+)%', cliCount: lines.length,
    serverPrintsProgressInItsLog: /progress\s*=/.test(server), serverSendsProgressToClient: false,
    note: 'whisper-server answers with one JSON body at the end; progress exists only in its own stderr log.',
  };
}

// 2. Which output carries noSpeechProb / avgLogprob / language probability.
if (want('fields')) {
  const viaServer = await withServer((s) => s.transcribe(jfk, { language: 'auto' }));
  const seg = viaServer.raw.segments?.[0] ?? {};
  const cli = await cliJson(jfk, { language: 'auto' });
  const cliSeg = cli.json?.transcription?.[0] ?? {};
  results.fields = {
    serverVerboseJson: { segmentKeys: Object.keys(seg), noSpeechProb: 'no_speech_prob' in seg, avgLogprob: 'avg_logprob' in seg,
      languageProbabilities: Boolean(viaServer.raw.language_probabilities), languageValue: viaServer.raw.language,
      detectedLanguageProbability: viaServer.transcript.languageProbability,
      languageProbabilitiesTop: Object.entries(viaServer.raw.language_probabilities ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 4),
      forcedLanguageHasProbabilities: Boolean((await withServer((s) => s.transcribe(jfk, { language: 'en' }))).raw.language_probabilities) },
    cliOjf: { segmentKeys: Object.keys(cliSeg), noSpeechProb: 'no_speech_prob' in cliSeg, avgLogprob: 'avg_logprob' in cliSeg,
      tokenProbabilities: Array.isArray(cliSeg.tokens), languageValue: cli.json?.result?.language ?? null,
      echoesModelPath: JSON.stringify(cli.json?.params ?? {}).includes('models') },
  };
}

// 3. whisper-server: does closing the request cancel the work, and does it write temporary files?
if (want('cancel')) {
  const long = readWav16k(join(samplesDir, 'jfk-repeated-180s.wav'));
  const tempBefore = new Set(readdirSync(tmpdir()));
  const engineBefore = new Set(readdirSync(exeDir));
  results.cancel = await withServer(async (s) => {
    const t0 = performance.now(); await s.transcribe(jfk, { language: 'en' }); const baseline = performance.now() - t0;
    const t1 = performance.now(); await s.transcribe(long, { language: 'en' }); const fullLong = performance.now() - t1;
    const ac = new AbortController();
    const started = s.transcribe(long, { language: 'en', signal: ac.signal }).catch((e) => e.name);
    await new Promise((r) => setTimeout(r, 1000));
    ac.abort();
    const abortedWith = await started;
    const t2 = performance.now(); await s.transcribe(jfk, { language: 'en' }); const afterAbort = performance.now() - t2;
    const serverLog = s.log();
    return {
      baselineShortMs: Math.round(baseline), fullLongMs: Math.round(fullLong), abortedWith,
      shortAfterAbortMs: Math.round(afterAbort),
      cancelsOnDisconnect: afterAbort < baseline + 0.5 * (fullLong - 1000),
      logMentionsAbort: /abort|cancel|disconnect/i.test(serverLog),
      note: 'If the server kept working on the aborted request, the next short request would wait for it.',
    };
  });
  const tempAfter = readdirSync(tmpdir()).filter((f) => !tempBefore.has(f));
  const engineAfter = readdirSync(exeDir).filter((f) => !engineBefore.has(f));
  results.tempFiles = {
    newInEngineFolder: engineAfter,
    newInTempMatchingWhisperOrWav: tempAfter.filter((f) => /whisper|\.wav$|ggml/i.test(f)).length,
    note: 'Server run without --convert; names of other new temp entries are not recorded (they may belong to other apps).',
  };
}

// 4. Encoding: Dutch output with diacritics through server JSON and cli JSON; Parakeet too.
if (want('encoding')) {
  const withDiacritics = fleurs.filter((c) => nonAscii(c.text));
  const clips = withDiacritics.length ? withDiacritics : fleurs.slice(0, 2);
  const server = await withServer(async (s) => {
    const out = [];
    for (const c of clips) {
      const r = await s.transcribe(c.samples, { language: 'nl' });
      out.push({ clip: c.id, expectedNonAscii: nonAscii(c.text), gotNonAscii: nonAscii(r.text), text: r.text, wer: Number(wer(c.text, r.text).toFixed(1)) });
    }
    return out;
  });
  const cli = [];
  for (const c of clips) {
    const r = await cliJson(c.samples, { language: 'nl' });
    const text = r.json ? joinText(parseVerboseJson(r.json)) : '';
    cli.push({ clip: c.id, gotNonAscii: nonAscii(text), text, mojibake: /Ã.|â€/.test(text) });
  }
  const nl5 = privateClip('nl-5s');
  let privateNl5 = 'ENVIRONMENT-SKIPPED: nl-5s not recorded';
  if (nl5) {
    privateNl5 = await withServer(async (s) => {
      const r = await s.transcribe(nl5.samples, { language: 'nl' });
      return { hasEenWithAccents: /één/.test(r.text), hasIdeeen: /ideeën/.test(r.text), hasCafe: /café/.test(r.text), wer: Number(wer(nl5.text, r.text).toFixed(1)) };
    });
  }
  results.encoding = { server, cli, privateNl5 };
}

// 5. A model in a folder named `Zoë ünï`: direct path vs 8.3 short path, server and cli.
if (want('nonascii')) {
  const dir = join(SCRATCH, 'Zoë ünï');
  mkdirSync(dir, { recursive: true });
  const copy = join(dir, modelFile);
  if (!existsSync(copy)) copyFileSync(model, copy);
  let shortPath = null;
  try {
    shortPath = execFileSync('cmd.exe', ['/d', '/c', `for %I in ("${copy}") do @echo %~sI`], { encoding: 'utf8' }).trim();
  } catch { /* 8.3 names unavailable */ }
  const hasShortName = Boolean(shortPath) && !/[^\x00-\x7f]/.test(shortPath);
  const tryCli = async (m, cwd = exeDir) => {
    const work = join(SCRATCH, `na-${Date.now()}`);
    mkdirSync(work, { recursive: true });
    try {
      writeFileSync(join(work, 'a.wav'), encodeWav(jfk));
      const r = await runCli({ exeDir, cwd, args: ['-m', m, '-f', join(work, 'a.wav'), '-l', 'en', '-np', '-nt'] });
      return { code: r.code, ok: r.code === 0 && /country/i.test(r.stdout.toString('utf8')) };
    } finally { rmSync(work, { recursive: true, force: true }); }
  };
  const tryServer = async (m, cwd = exeDir) => {
    try {
      const s = await startServer({ exeDir, cwd, model: m, readyTimeoutMs: 60000 });
      try { const r = await s.transcribe(jfk, { language: 'en' }); return { ok: /country/i.test(r.text) }; } finally { await s.stop(); }
    } catch (err) { return { ok: false, error: err.message.split('\n')[0] }; }
  };
  // Audio file in a non-ASCII folder too (cli mode writes audio under %LOCALAPPDATA%, which holds the user name).
  const audioDir = join(dir, 'audio');
  mkdirSync(audioDir, { recursive: true });
  writeFileSync(join(audioDir, 'a.wav'), encodeWav(jfk));
  let audioShort = null;
  try { audioShort = execFileSync('cmd.exe', ['/d', '/c', `for %I in ("${join(audioDir, 'a.wav')}") do @echo %~sI`], { encoding: 'utf8' }).trim(); } catch { /* none */ }
  const audioCli = async (f) => {
    const r = await runCli({ exeDir, args: ['-m', model, '-f', f, '-l', 'en', '-np', '-nt'] });
    return { code: r.code, ok: r.code === 0 && /country/i.test(r.stdout.toString('utf8')) };
  };
  results.nonAscii = {
    folder: 'Zoë ünï (under the dev scratch folder)', shortNameAvailable: hasShortName,
    modelDirect: { cli: await tryCli(copy), server: await tryServer(copy) },
    modelShort: hasShortName ? { cli: await tryCli(shortPath), server: await tryServer(shortPath) } : 'no 8.3 name on this volume',
    // cwd = the model's folder (CreateProcessW sets it in UTF-16) and a relative, ASCII-only `-m`.
    // The exe still loads its DLLs from its own folder, which Windows searches before the cwd.
    modelRelativeCwd: { cli: await tryCli(modelFile, dir), server: await tryServer(modelFile, dir) },
    audioDirect: await audioCli(join(audioDir, 'a.wav')),
    audioShort: audioShort && !/[^\x00-\x7f]/.test(audioShort) ? await audioCli(audioShort) : 'no 8.3 name',
  };
  rmSync(audioDir, { recursive: true, force: true });
}

// 6. Auto-detect: Dutch clips, and one mixed EN+NL clip (jfk followed by a Dutch FLEURS sentence).
if (want('autodetect')) {
  const mixed = new Int16Array(jfk.length + fleurs[0].samples.length);
  mixed.set(jfk); mixed.set(fleurs[0].samples, jfk.length);
  const mixedNlFirst = new Int16Array(mixed.length);
  mixedNlFirst.set(fleurs[0].samples); mixedNlFirst.set(jfk, fleurs[0].samples.length);
  const priv = ['nl-5s', 'nl-30s', 'en-5s'].map(privateClip).filter(Boolean);
  results.autodetect = await withServer(async (s) => {
    const row = async (id, samples, expected) => {
      const r = await s.transcribe(samples, { language: 'auto' });
      const p = r.transcript.languageProbabilities ?? {};
      return { clip: id, expected, detected: r.transcript.language, probability: r.transcript.languageProbability,
        pDutch: p.nl ?? null, pEnglish: p.en ?? null };
    };
    const out = [];
    for (const c of fleurs) out.push(await row(c.id, c.samples, 'nl'));
    for (const c of priv) out.push(await row(c.id, c.samples, c.language));
    out.push(await row('mixed-en-then-nl', mixed, 'mixed'));
    out.push(await row('mixed-nl-then-en', mixedNlFirst, 'mixed'));
    const nl = out.filter((r) => r.expected === 'nl');
    return { rows: out, dutchCorrect: `${nl.filter((r) => r.detected === 'nl').length}/${nl.length}`,
      privateClips: priv.length ? priv.map((c) => c.id) : 'ENVIRONMENT-SKIPPED: not recorded' };
  });
}

// 7. What silence produces: digital silence, quiet noise, and the private silence-10s clip if present.
if (want('silence')) {
  const tenS = 160000;
  const digital = new Int16Array(tenS);
  let seed = 1;
  const noise = Int16Array.from({ length: tenS }, () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 200) - 100; }); // about -50 dBFS
  const room = privateClip('silence-10s');
  const inputs = [['digital-silence-10s', digital], ['noise-50dBFS-10s', noise], ...(room ? [['silence-10s (private)', room.samples]] : [])];
  const whisper = await withServer(async (s) => {
    const out = [];
    for (const [id, a] of inputs) {
      for (const language of ['en', 'nl', 'auto']) {
        const r = await s.transcribe(a, { language });
        out.push({ input: id, language, text: r.text, segments: r.transcript.segments.map((g) => ({ noSpeechProb: g.noSpeechProb, avgLogprob: g.avgLogprob })) });
      }
    }
    return out;
  });
  let parakeet = 'not run';
  try {
    const p = parakeetCandidate({ threads: 4 });
    await p.start();
    try {
      parakeet = [];
      for (const [id, a] of inputs) parakeet.push({ input: id, text: (await p.transcribe(a)).text });
    } finally { await p.stop(); }
  } catch (err) { parakeet = `could not run: ${err.message.split('\n')[0]}`; }
  results.silence = { whisper, parakeet, privateSilence: room ? 'included' : 'ENVIRONMENT-SKIPPED: not recorded' };
}

mkdirSync(RESULTS_DIR, { recursive: true });
const file = join(RESULTS_DIR, 'checks.json');
const prev = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
writeFileSync(file, `${JSON.stringify({ ...prev, ...results }, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
void cleanEnv;
