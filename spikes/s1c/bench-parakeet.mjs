// node bench-parakeet.mjs [--candidates npm-cpu,stock-cpu,stock-directml,newer-cpu,newer-directml,ggml-cpu,ggml-vulkan] [--runs 5]
//  npm-*     sherpa-onnx-node as published (what S1d and S24 use)
//  stock-*   our DirectML build with sherpa-onnx's own pinned ONNX Runtime 1.14.1
//  newer-*   our DirectML build with Microsoft's ONNX Runtime 1.24.4
//  ggml-*    whisper.cpp's parakeet-cli, official CPU build or our Vulkan build
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseParakeetCli } from './lib/parakeet-cli.mjs';
import { hostState } from './lib/host.mjs';
import { CI, CPU_BUILD, DEV_CACHE, MODELS, PARAKEET_GGML, ROOT, SAMPLES, SPIKE_DIR } from './lib/paths.mjs';
import { median, pooledWer, wordErrors } from './lib/text.mjs';

const { values } = parseArgs({
  options: {
    candidates: { type: 'string', default: 'npm-cpu,stock-cpu,stock-directml,newer-cpu,newer-directml,ggml-cpu,ggml-vulkan' },
    runs: { type: 'string', default: '5' },
    out: { type: 'string', default: join(SPIKE_DIR, 'results') },
  },
});
const runs = Number(values.runs);
const onnxModel = join(DEV_CACHE, 'models', 'parakeet-tdt-0.6b-v3-int8'); // S1d's pinned download

/** A copy of the published packages with the DLLs of one of our builds laid over them. */
function packageDir(variant) {
  const dir = join(ROOT, `node-${variant}`);
  rmSync(dir, { recursive: true, force: true });
  for (const name of ['sherpa-onnx-node', 'sherpa-onnx-win-x64']) {
    cpSync(join(SPIKE_DIR, 'node_modules', name), join(dir, 'node_modules', name), { recursive: true });
  }
  if (variant !== 'npm') {
    const build = join(CI, `sherpa-directml-${variant}`);
    for (const file of readdirSync(build)) cpSync(join(build, file), join(dir, 'node_modules', 'sherpa-onnx-win-x64', file));
  }
  return dir;
}

function sherpa(variant, provider) {
  if (variant !== 'npm' && !existsSync(join(CI, `sherpa-directml-${variant}`))) return { error: 'build not present' };
  const run = spawnSync(
    process.execPath,
    [join(SPIKE_DIR, 'parakeet-worker.mjs'), packageDir(variant), provider, onnxModel, String(runs)],
    { encoding: 'utf8', timeout: 900_000, maxBuffer: 64 * 1024 * 1024 },
  );
  const notes = run.stderr
    .split(/\r?\n/)
    .filter((l) => /directml|dml|fallback|error|fail|unsupported/i.test(l))
    .map((l) => l.replace(/[A-Z]:[\\/][^'"]*[\\/]/gi, '…/').slice(0, 400))
    .slice(0, 20);
  const line = run.stdout.split(/\r?\n/).find((l) => l.startsWith('{"loadMs"'));
  if (run.status !== 0 || !line) return { error: `worker exited with ${run.status ?? run.signal}`, backendLog: notes };
  return { ...JSON.parse(line), backendLog: notes };
}

function ggml(build) {
  const dir = build === 'cpu' ? join(CPU_BUILD, 'Release') : join(CI, 'whisper-vulkan');
  const exe = join(dir, 'parakeet-cli.exe');
  if (!existsSync(exe)) return { error: 'build not present' };
  const clips = JSON.parse(readFileSync(join(SAMPLES, 'clips.json'), 'utf8'));
  const latencyFiles = ['jfk-5s.wav', 'jfk.wav', 'jfk-28s.wav'];
  // One process, many files: the model loads once, and the first file is the warm-up.
  const files = ['jfk-5s.wav', ...latencyFiles.flatMap((f) => Array(runs).fill(f)), ...clips.map((c) => c.file)];
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GGML_')));
  const run = spawnSync(exe, ['-m', join(MODELS, PARAKEET_GGML), '-t', '4', ...files.flatMap((f) => ['-f', join(SAMPLES, f)])], {
    cwd: dir,
    env,
    encoding: 'utf8',
    timeout: 1_200_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  const log = `${run.stderr}`;
  const backendLog = log
    .split(/\r?\n/)
    .filter((l) => /vulkan|load_backend|backend_init|error|fail/i.test(l))
    .map((l) => l.replace(/[A-Z]:[\\/][^'"]*[\\/]/gi, '…/'))
    .slice(0, 20);
  const parsed = parseParakeetCli(run.stdout, log);
  if (run.status !== 0 || parsed.files.length !== files.length) {
    return { error: `parakeet-cli exited with ${run.status ?? run.signal} after ${parsed.files.length}/${files.length} files`, backendLog };
  }
  const result = { loadMs: parsed.loadMs, firstRequestMs: parsed.files[0].ms, latency: {}, backendLog };
  latencyFiles.forEach((file, i) => {
    const times = parsed.files.slice(1 + i * runs, 1 + (i + 1) * runs).map((f) => f.ms);
    result.latency[file] = { medianMs: median(times), allMs: times };
  });
  result.clips = clips.map((clip, i) => {
    const { ms, text } = parsed.files[1 + latencyFiles.length * runs + i];
    return { name: clip.name, lang: clip.lang, ms, ...wordErrors(clip.text, text), text };
  });
  result.wer = {
    en: pooledWer(result.clips.filter((c) => c.lang === 'en')),
    nl: pooledWer(result.clips.filter((c) => c.lang === 'nl')),
  };
  return result;
}

mkdirSync(values.out, { recursive: true });
if (!existsSync(join(SPIKE_DIR, 'node_modules', 'sherpa-onnx-win-x64'))) execFileSync('npm', ['ci'], { cwd: SPIKE_DIR, shell: true });
for (const name of values.candidates.split(',')) {
  const [variant, provider] = name.split('-');
  const host = await hostState();
  const measured = variant === 'ggml' ? ggml(provider) : sherpa(variant, provider);
  const result = { candidate: name, runs, host, ...measured };
  writeFileSync(join(values.out, `parakeet-${name}.json`), `${JSON.stringify(result, null, 2)}\n`);
  const lat = result.latency && Object.values(result.latency).map((l) => l.medianMs).join('/');
  console.log(`${name}: ${result.error ?? `load ${result.loadMs} first ${result.firstRequestMs} 5/11/28s ${lat} wer ${JSON.stringify(result.wer)}`}`);
}
