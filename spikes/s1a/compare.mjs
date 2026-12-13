// node compare.mjs: side questions from results.csv that the rule does not answer.
// -ac effect on the 5 s clips, cli vs server (model load per run), threads, CPU vs BLAS. Writes results/compare.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS_DIR } from './lib/paths.mjs';
import { parseCsv, quantile } from './summarize.mjs';

const rows = parseCsv(readFileSync(join(RESULTS_DIR, 'results.csv'), 'utf8')).filter((r) => r.ms !== '' && r.live === 'false');
const SHORT = ['en-5s', 'nl-5s'];
const pick = (f) => rows.filter((r) => SHORT.includes(r.clip) && f(r));
const stat = (rs) => (rs.length ? { medianMs: quantile(rs.map((r) => Number(r.ms)), 0.5), wer: Number((rs.reduce((a, r) => a + Number(r.wer), 0) / rs.length).toFixed(1)), n: rs.length } : null);

const out = { ac: {}, cliVsServer: {}, threads: {}, blasVsCpu: {} };
const models = [...new Set(rows.filter((r) => r.engine === 'whisper').map((r) => r.model))];
for (const m of models) {
  for (const v of ['cpu', 'blas']) {
    const full = stat(pick((r) => r.model === m && r.variant === v && r.mode === 'server' && r.threads === '4' && r.quality === 'fast' && r.audioCtx === '0'));
    const ac = stat(pick((r) => r.model === m && r.variant === v && r.mode === 'server' && r.threads === '4' && r.quality === 'fast' && r.audioCtx === 'auto'));
    if (full && ac) out.ac[`${m}/${v}`] = { full, ac, werDelta: Number((ac.wer - full.wer).toFixed(1)) };
    if (full) out.blasVsCpu[`${m}/${v}`] = full;
  }
  const cli = stat(pick((r) => r.model === m && r.mode === 'cli'));
  const srv = stat(pick((r) => r.model === m && r.variant === 'cpu' && r.mode === 'server' && r.threads === '4' && r.quality === 'fast' && r.audioCtx === '0'));
  if (cli && srv) out.cliVsServer[m] = { cli, server: srv, loadCostMs: cli.medianMs - srv.medianMs };
  for (const t of ['4', '6', '8']) {
    const s = stat(pick((r) => r.model === m && r.variant === 'cpu' && r.mode === 'server' && r.threads === t && r.quality === 'fast' && r.audioCtx === '0'));
    if (s) (out.threads[m] ??= {})[`t${t}`] = s;
  }
}
for (const t of ['4', '6', '8']) {
  const s = stat(pick((r) => r.engine === 'parakeet' && r.threads === t));
  if (s) (out.threads.parakeet ??= {})[`t${t}`] = s;
}
writeFileSync(join(RESULTS_DIR, 'compare.json'), `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify(out, null, 1));
