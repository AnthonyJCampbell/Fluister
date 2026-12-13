// node summarize.mjs [--in results.csv] [--write-measured]
// Reads the bench rows, prints the comparison table and applies the rule of SPEC §4.4.1:
//   drop configurations that miss the latency limits (5 s clips: median <= 1500 ms; 30 s clips: median <= 2000 ms),
//   of the rest pick the lowest WER (English and Dutch weighted equally); if two are within 2 WER points,
//   pick the faster (5 s median).
// Writes results/summary.md; with --write-measured also app/models/measured.json (RTF per model).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_DIR, RESULTS_DIR } from './lib/paths.mjs';

export const LIMITS = Object.freeze({ shortMs: 1500, longMs: 2000, werTie: 2 });
const SHORT = ['en-5s', 'nl-5s'];
const LONG = ['en-30s', 'nl-30s'];
const EN = ['jfk', 'en-5s', 'en-30s', 'en-70s-pauses'];
const NL = ['nl-5s', 'nl-30s'];

export function parseCsv(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    const cells = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') quoted = false; else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { cells.push(cur); cur = ''; } else cur += ch;
    }
    cells.push(cur);
    rows.push(cells);
  }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

export const quantile = (xs, q) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)];
};
const median = (xs) => quantile(xs, 0.5);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** One entry per configuration (candidate, quality, audioCtx, live) with per-clip stats. */
export function aggregate(rows) {
  const configs = new Map();
  for (const r of rows) {
    if (!r.clip || r.ms === '' || r.ms === undefined) continue;
    const key = [r.candidate, r.quality, r.audioCtx, r.live].join('|');
    if (!configs.has(key)) configs.set(key, { key, candidate: r.candidate, engine: r.engine, mode: r.mode, variant: r.variant, model: r.model, threads: Number(r.threads), quality: r.quality, audioCtx: r.audioCtx, live: r.live === 'true', loadMs: Number(r.loadMs) || null, clips: {} });
    const c = configs.get(key);
    (c.clips[r.clip] ??= { ms: [], wer: [], rtf: [], audioMs: Number(r.audioMs) });
    c.clips[r.clip].ms.push(Number(r.ms));
    c.clips[r.clip].wer.push(Number(r.wer));
    c.clips[r.clip].rtf.push(Number(r.rtf));
  }
  for (const c of configs.values()) {
    for (const s of Object.values(c.clips)) { s.median = median(s.ms); s.p95 = quantile(s.ms, 0.95); s.werMean = mean(s.wer); }
    const max = (ids) => { const v = ids.map((id) => c.clips[id]?.median).filter((x) => x !== undefined && x !== null); return v.length === ids.length ? Math.max(...v) : null; };
    c.shortMedian = max(SHORT);
    c.longMedian = max(LONG);
    const langWer = (ids) => mean(ids.map((id) => c.clips[id]?.werMean).filter((x) => x !== undefined && x !== null));
    c.werEn = langWer(EN);
    c.werNl = langWer(NL);
    c.wer = c.werEn !== null && c.werNl !== null ? (c.werEn + c.werNl) / 2 : null;
  }
  return [...configs.values()];
}

/** The rule. Returns { eligible, dropped, pick, reason }. */
export function applyRule(configs, limits = LIMITS) {
  const dropped = [];
  const eligible = [];
  for (const c of configs) {
    if (c.wer === null || c.shortMedian === null || c.longMedian === null) { dropped.push({ c, why: 'not measured on every fixture' }); continue; }
    if (c.shortMedian > limits.shortMs) { dropped.push({ c, why: `5 s median ${c.shortMedian} ms > ${limits.shortMs}` }); continue; }
    if (c.longMedian > limits.longMs) { dropped.push({ c, why: `30 s median ${c.longMedian} ms > ${limits.longMs}` }); continue; }
    eligible.push(c);
  }
  if (!eligible.length) return { eligible, dropped, pick: null, reason: 'no configuration meets the latency limits' };
  const best = Math.min(...eligible.map((c) => c.wer));
  const tied = eligible.filter((c) => c.wer - best <= limits.werTie).sort((a, b) => a.shortMedian - b.shortMedian);
  const pick = tied[0];
  const reason = tied.length > 1
    ? `${tied.length} configurations within ${limits.werTie} WER points of the best (${best.toFixed(1)}); picked the fastest on the 5 s clips`
    : `lowest WER (${best.toFixed(1)})`;
  return { eligible, dropped, pick, reason };
}

const f = (x, d = 0) => (x === null || x === undefined || Number.isNaN(x) ? '–' : Number(x).toFixed(d));

export function table(configs) {
  const lines = ['| Configuration | quality | -ac | live | load ms | 5 s median (max EN/NL) | 30 s median | 70 s after release | WER EN | WER NL | WER |',
    '|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const c of [...configs].sort((a, b) => (a.wer ?? 999) - (b.wer ?? 999))) {
    lines.push(`| ${c.candidate} | ${c.quality} | ${c.audioCtx} | ${c.live ? 'on' : 'off'} | ${f(c.loadMs)} | ${f(c.shortMedian)} | ${f(c.longMedian)} | ${f(c.clips['en-70s-pauses']?.median)} | ${f(c.werEn, 1)} | ${f(c.werNl, 1)} | ${f(c.wer, 1)} |`);
  }
  return lines.join('\n');
}

/** RTF per model: median ms / audio ms on the 30 s clips, threads 4, fast, -ac 0, live off, warm mode. */
export function measured(configs) {
  const out = {};
  for (const c of configs) {
    if (c.threads !== 4 || c.quality !== 'fast' || c.audioCtx !== '0' || c.live || c.mode === 'cli') continue;
    const rtfs = LONG.flatMap((id) => c.clips[id]?.rtf ?? []);
    if (!rtfs.length) continue;
    const rtf = Number(median(rtfs).toFixed(3));
    const prev = out[c.model];
    if (!prev || rtf < prev.rtf) out[c.model] = { rtf, engine: c.engine, variant: c.variant };
  }
  return out;
}

async function main() {
  const { values } = parseArgs({ options: { in: { type: 'string', default: 'results.csv' }, 'write-measured': { type: 'boolean', default: false } } });
  const file = join(RESULTS_DIR, values.in);
  if (!existsSync(file)) { console.error(`no ${file}; run bench.mjs first`); process.exit(1); }
  const configs = aggregate(parseCsv(readFileSync(file, 'utf8')));
  const { dropped, pick, reason } = applyRule(configs);
  const md = [`# Bench summary (${values.in})`, '', table(configs), '', '## Rule (SPEC §4.4.1)', '',
    ...dropped.map(({ c, why }) => `- dropped ${c.key}: ${why}`), '',
    pick ? `**Pick:** ${pick.key}: ${reason}.` : `**No pick:** ${reason}.`, ''].join('\n');
  writeFileSync(join(RESULTS_DIR, values.in.replace(/\.csv$/, '-summary.md')), md);
  console.log(md);
  if (values['write-measured']) {
    const path = join(REPO_DIR, 'app', 'models', 'measured.json');
    mkdirSync(dirname(path), { recursive: true });
    const body = { comment: 'Measured real-time factor per model on the demo laptop (SPEC §4.4.2 step 7). Written by S1a (spikes/s1a/summarize.mjs); hand-maintained; never regenerated by pin:models.',
      machine: 'Intel i7-10510U, 16 GB, Windows 11, plugged in, Best performance', measuredAt: new Date().toISOString().slice(0, 10),
      method: 'median of engine time / audio time on en-30s and nl-30s, engine warm, 4 threads, quality fast, live segmentation off', models: measured(configs) };
    writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`);
    console.log(`wrote ${path}`);
  }
}

if (process.argv[1]?.endsWith('summarize.mjs')) await main();
