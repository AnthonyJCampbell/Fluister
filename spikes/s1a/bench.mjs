// node bench.mjs [--runs 10] [--only <regex>] [--clips a,b] [--fleurs N] [--plan full|quick] [--dry-run]
// The S1a bake-off (SPEC §4.4.1). For every candidate, engine warm: WER and release -> text time per clip,
// live segmentation on and off, fast vs accurate, -ac on/off for 5 s clips, threads 4/6/8, model load time,
// peak memory. Appends one row per run to results/results.csv; `node summarize.mjs` applies the rule.
//
// Release -> text time = the engine calls after the user stops. Per D22 the recording always reaches the engine
// as segments cut at pauses (S1d's VAD and cut plan): live off = all segments in order after release; live on =
// the virtual schedule of lib/live.mjs. One pass gives both rows. Both exclude the recorder,
// the filter, the formatter and paste, which cost milliseconds.
// Early drop: a configuration whose median after 3 runs is above twice the limit (5 s clips 3000 ms, 30 s clips
// 4000 ms) is too slow for the rule: its remaining clips get one run each, for the WER column. Keeps the bench short.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { WHISPER_MODELS } from './fetch-models.mjs';
import { parakeetCandidate, whisperCandidate } from './lib/engines.mjs';
import { fleursClips, loadManifest, locate } from './lib/fixtures.mjs';
import { schedule, slice } from './lib/live.mjs';
import { RESULTS_DIR, S1D_DIR } from './lib/paths.mjs';
import { durationMs, readWav16k, toFloat32 } from './lib/wav.mjs';
import { wer } from './lib/wer.mjs';

export const CSV_HEADER = ['ts', 'candidate', 'engine', 'mode', 'variant', 'model', 'threads', 'quality', 'audioCtx', 'live',
  'clip', 'language', 'private', 'run', 'audioMs', 'segments', 'ms', 'rtf', 'wer', 'detectedLanguage', 'loadMs', 'note'];

export const csvLine = (values) => values.map((v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}).join(',');

/** Twice the §4.4.1 limit for the rule's clips; null for clips the rule does not judge. */
export const earlyDropCapMs = (clipId) => (/^(en|nl)-5s$/.test(clipId) ? 3000 : /^(en|nl)-30s$/.test(clipId) ? 4000 : null);

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

/** Which configurations each candidate runs. `quick` is for prep: proves every path once. */
export function plan(kind, tag) {
  const cands = [];
  const models = Object.entries(WHISPER_MODELS);
  for (const variant of ['cpu', 'blas']) {
    for (const [modelId, modelFile] of models) {
      cands.push({ make: () => whisperCandidate({ tag, variant, modelId, modelFile, threads: 4, mode: 'server' }),
        configs: [{ quality: 'fast', audioCtx: 0 }, { quality: 'fast', audioCtx: 'auto', shortOnly: true },
          ...(kind === 'full' ? [{ quality: 'accurate', audioCtx: 0 }] : [])] });
    }
  }
  for (const threads of kind === 'full' ? [6, 8] : []) {
    for (const modelId of ['base-q5_1', 'small-q5_1', 'large-v3-turbo-q5_0']) {
      cands.push({ make: () => whisperCandidate({ tag, variant: 'cpu', modelId, modelFile: WHISPER_MODELS[modelId], threads, mode: 'server' }),
        configs: [{ quality: 'fast', audioCtx: 0, shortOnly: true }] });
    }
  }
  for (const modelId of ['base-q5_1', 'small-q5_1', 'large-v3-turbo-q5_0']) { // cli: model load per run (D5)
    cands.push({ make: () => whisperCandidate({ tag, variant: 'cpu', modelId, modelFile: WHISPER_MODELS[modelId], threads: 4, mode: 'cli' }),
      configs: [{ quality: 'fast', audioCtx: 0, shortOnly: true, liveOnly: false, runs: 3 }] });
  }
  for (const threads of kind === 'full' ? [4, 6, 8] : [4]) {
    cands.push({ make: () => parakeetCandidate({ threads }),
      configs: [{ quality: 'fast', audioCtx: 0, ...(threads === 4 ? {} : { shortOnly: true }) }] });
  }
  return cands;
}

async function vadFor(samples) {
  const { detectSpeech } = await import(pathToFileURL(join(S1D_DIR, 'lib', 'vad.mjs')).href);
  const { planSegments } = await import(pathToFileURL(join(S1D_DIR, 'lib', 'cuts.mjs')).href);
  const float = toFloat32(samples);
  const regions = detectSpeech(float);
  return { regions, segments: regions.length ? planSegments(regions, float) : [] };
}

async function main() {
  const { values } = parseArgs({ options: {
    runs: { type: 'string', default: '10' }, only: { type: 'string' }, clips: { type: 'string' }, config: { type: 'string' },
    out: { type: 'string', default: 'results.csv' }, fleurs: { type: 'string', default: '0' }, plan: { type: 'string', default: 'full' }, 'dry-run': { type: 'boolean', default: false },
  } });
  const runs = Number(values.runs);
  const { tag } = JSON.parse(readFileSync(join(RESULTS_DIR, 'engine.json'), 'utf8'));
  const manifest = loadManifest();
  const wanted = values.clips?.split(',');
  const clips = [];
  for (const c of [...manifest.clips, ...fleursClips(Number(values.fleurs))]) {
    if (wanted && !wanted.includes(c.id)) continue;
    const where = c.path ? { path: c.path } : locate(c);
    if (where.missing) { console.log(`ENVIRONMENT-SKIPPED ${c.id}: ${where.missing}`); continue; }
    const samples = readWav16k(where.path);
    clips.push({ ...c, samples, audioMs: durationMs(samples), short: durationMs(samples) <= 8000, ...(await vadFor(samples)) });
  }
  clips.sort((a, b) => a.audioMs - b.audioMs); // shortest first, so a too-slow verdict comes early
  console.log(`fixtures from ${manifest.source}: ${clips.map((c) => `${c.id} (${c.audioMs} ms, ${c.segments.length} seg)`).join(', ')}`);
  const only = values.only ? new RegExp(values.only) : null;
  const candidates = plan(values.plan, tag).filter((c) => !only || only.test(c.make().id));
  if (values['dry-run']) { for (const c of candidates) console.log(c.make().id, JSON.stringify(c.configs)); return; }

  mkdirSync(RESULTS_DIR, { recursive: true });
  const csv = join(RESULTS_DIR, values.out);
  if (!existsSync(csv)) writeFileSync(csv, `${CSV_HEADER.join(',')}\n`);
  const memory = {};
  for (const spec of candidates) {
    const cand = spec.make();
    let loadMs;
    try {
      ({ loadMs } = await cand.start());
    } catch (err) {
      console.log(`${cand.id}: failed to start: ${err.message.split('\n')[0]}`);
      appendFileSync(csv, `${csvLine([new Date().toISOString(), cand.id, cand.engine, cand.mode, cand.variant, cand.model, cand.threads, '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'start failed'])}\n`);
      continue;
    }
    try {
      await cand.transcribe(clips[0].samples, { language: clips[0].language }); // warm-up, discarded
      const pick = values.config?.split(',').map(Number); // --config 0,2: only these configuration indices
      for (const config of spec.configs.filter((_, i) => !pick || pick.includes(i))) {
        let tooSlow = false; // once set, remaining clips of this configuration get one run (enough for WER)
        for (const clip of clips) {
          if (config.shortOnly && !clip.short) continue;
          // D22: every recording reaches the engine as the same pause-cut segments, so one pass gives both rows:
          // live off = all segments transcribed in order after release (sum); live on = the virtual-clock queue.
          const lives = config.liveOnly === false || clip.segments.length === 0 ? [false] : [false, true];
          const times = [];
          const maxRuns = tooSlow || !clip.text ? 1 : config.runs ?? runs; // silence is outside the rule: one run
          for (let run = 1; run <= maxRuns; run += 1) {
            const opts = { language: clip.language, quality: config.quality, audioCtx: config.audioCtx };
            let durations;
            let text;
            let detected = null;
            if (clip.segments.length) {
              const outs = [];
              for (const s of clip.segments) outs.push(await cand.transcribe(slice(clip.samples, s), opts));
              durations = outs.map((o) => o.ms);
              text = outs.map((o) => o.text).join(' ');
              detected = outs[0]?.language ?? null;
            } else { // the VAD found no speech (e.g. silence): the whole clip, to see what the engine makes of it
              const out = await cand.transcribe(clip.samples, opts);
              durations = [out.ms];
              ({ text } = out);
              detected = out.language;
            }
            const engineMs = durations.reduce((a, b) => a + b, 0);
            const w = wer(clip.text, text);
            for (const live of lives) {
              const ms = live ? schedule(clip.segments, durations, clip.audioMs).afterReleaseMs : engineMs;
              appendFileSync(csv, `${csvLine([new Date().toISOString(), cand.id, cand.engine, cand.mode, cand.variant, cand.model, cand.threads,
                config.quality, config.audioCtx, live, clip.id, clip.language, Boolean(clip.private), run, clip.audioMs, durations.length, ms,
                (engineMs / clip.audioMs).toFixed(3), w.toFixed(1), detected, loadMs, ''])}\n`);
            }
            times.push(engineMs);
            // Engine memory after every run (the Parakeet worker reports its own; whisper-server is read by pid).
            const mem = cand.memoryMb();
            appendFileSync(join(RESULTS_DIR, 'memory-per-run.jsonl'), `${JSON.stringify({ ts: new Date().toISOString(), candidate: cand.id,
              quality: config.quality, audioCtx: config.audioCtx, clip: clip.id, run, segments: durations.length, ...mem })}\n`);
            if (cand.engine === 'parakeet' && mem.rssMb > 2048) { // finding for the warm speech host: restart, note it
              await cand.stop();
              await cand.start();
              appendFileSync(join(RESULTS_DIR, 'memory-per-run.jsonl'), `${JSON.stringify({ ts: new Date().toISOString(), candidate: cand.id, clip: clip.id, run, event: 'worker restarted: rss > 2048 MB' })}\n`);
            }
            const cap = earlyDropCapMs(clip.id);
            if (run === 3 && cap !== null && median(times) > cap) {
              tooSlow = true;
              appendFileSync(csv, `${csvLine([new Date().toISOString(), cand.id, cand.engine, cand.mode, cand.variant, cand.model, cand.threads,
                config.quality, config.audioCtx, false, clip.id, clip.language, Boolean(clip.private), '', clip.audioMs, '', '', '', '', '', loadMs, `early drop: live-off median > ${cap} ms`])}\n`);
              break;
            }
          }
          console.log(`${cand.id} ${config.quality} ac=${config.audioCtx} ${clip.id}: live-off median ${median(times)} ms`);
        }
      }
      memory[cand.id] = { peakMb: cand.peakMemoryMb(), loadMs };
    } catch (err) {
      console.log(`${cand.id}: failed: ${err.message.split('\n')[0]}`);
    } finally {
      await cand.stop();
    }
  }
  const memFile = join(RESULTS_DIR, `${values.out.replace(/\.csv$/, '')}-memory.json`);
  const prev = existsSync(memFile) ? JSON.parse(readFileSync(memFile, 'utf8')) : {};
  writeFileSync(memFile, `${JSON.stringify({ ...prev, ...memory }, null, 2)}\n`);
}

if (process.argv[1]?.endsWith('bench.mjs')) await main();
