// node bench-whisper.mjs [--models base,small,turbo] [--candidates cpu,vulkan,openvino-gpu,openvino-cpu] [--runs 5]
// Each candidate runs as a warm whisper-server on 127.0.0.1; a request is timed from posting the WAV to the text.
// Candidates of one model run back to back, so they see about the same background load.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { hostState, watchGpu } from './lib/host.mjs';
import { CI, CPU_BUILD, MODELS, SAMPLES, SPIKE_DIR, WHISPER_MODELS } from './lib/paths.mjs';
import { median, pooledWer, wordErrors } from './lib/text.mjs';

const { values } = parseArgs({
  options: {
    models: { type: 'string', default: 'base,small,turbo' },
    candidates: { type: 'string', default: 'cpu,vulkan,openvino-gpu,openvino-cpu' },
    runs: { type: 'string', default: '5' },
    out: { type: 'string', default: join(SPIKE_DIR, 'results') },
  },
});

const CANDIDATES = {
  cpu: { dir: join(CPU_BUILD, 'Release'), args: [] },
  vulkan: { dir: join(CI, 'whisper-vulkan'), args: [] },
  'openvino-gpu': { dir: join(CI, 'whisper-openvino'), args: ['-oved', 'GPU'] },
  'openvino-cpu': { dir: join(CI, 'whisper-openvino'), args: ['-oved', 'CPU'] },
};
const LATENCY = ['jfk-5s.wav', 'jfk.wav', 'jfk-28s.wav'];
const clips = JSON.parse(readFileSync(join(SAMPLES, 'clips.json'), 'utf8'));

const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

async function transcribe(port, file, language) {
  const form = new FormData();
  form.set('file', new Blob([readFileSync(join(SAMPLES, file))], { type: 'audio/wav' }), 'audio.wav');
  form.set('language', language);
  form.set('response_format', 'json');
  const began = performance.now();
  const res = await fetch(`http://127.0.0.1:${port}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(600_000) });
  const body = await res.json();
  const ms = Math.round(performance.now() - began);
  if (!res.ok || typeof body.text !== 'string') throw new Error(`server answered ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
  return { ms, text: body.text.trim() };
}

async function bench(name, model) {
  const { dir, args } = CANDIDATES[name];
  const exe = join(dir, 'whisper-server.exe');
  const result = { candidate: name, model, modelFile: WHISPER_MODELS[model], runs: Number(values.runs) };
  if (!existsSync(exe)) return { ...result, error: 'build not present' };

  result.host = await hostState();
  const port = await freePort();
  // GGML_* variables can change which backend is used (SPEC §4.4.3 removes them too).
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GGML_')));
  const began = performance.now();
  const server = spawn(
    exe,
    ['-m', join(MODELS, WHISPER_MODELS[model]), '--host', '127.0.0.1', '--port', String(port), '-t', '4', '-bs', '2', '-bo', '2', '-sns', ...args],
    { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  server.stdout.on('data', (c) => (log += c));
  server.stderr.on('data', (c) => (log += c));
  let exited = null;
  server.on('exit', (code) => (exited = code));
  let gpu;
  try {
    for (;;) {
      if (exited !== null) throw new Error(`server exited with code ${exited}`);
      if (performance.now() - began > 600_000) throw new Error('server not ready after 10 minutes');
      try {
        await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) });
        break;
      } catch {
        await sleep(100);
      }
    }
    result.loadMs = Math.round(performance.now() - began);
    if (/failed to init OpenVINO/.test(log)) throw new Error('OpenVINO encoder did not load; the server fell back to the CPU');
    result.firstRequestMs = (await transcribe(port, LATENCY[0], 'en')).ms;

    gpu = watchGpu(server.pid);
    result.latency = {};
    for (const file of LATENCY) {
      const times = [];
      for (let i = 0; i < result.runs; i++) times.push((await transcribe(port, file, 'en')).ms);
      result.latency[file] = { medianMs: median(times), allMs: times };
    }

    result.clips = [];
    for (const clip of clips) {
      const { ms, text } = await transcribe(port, clip.file, clip.lang);
      result.clips.push({ name: clip.name, lang: clip.lang, ms, ...wordErrors(clip.text, text), text });
    }
    result.wer = {
      en: pooledWer(result.clips.filter((c) => c.lang === 'en')),
      nl: pooledWer(result.clips.filter((c) => c.lang === 'nl')),
    };
  } catch (error) {
    result.error = error.message;
  } finally {
    if (gpu) result.gpu = gpu.stop();
    server.kill();
    // The backend's own account of what it used, without local folder names.
    result.backendLog = [...new Set(log.split(/\r?\n/))]
      .filter((l) => /vulkan|openvino|load_backend|backend_init|system_info|error|fail/i.test(l))
      .map((l) => l.replace(/[A-Z]:[\\/][^'"]*[\\/]/gi, '…/'))
      .slice(0, 40);
  }
  return result;
}

mkdirSync(values.out, { recursive: true });
for (const model of values.models.split(',')) {
  for (const name of values.candidates.split(',')) {
    const result = await bench(name, model);
    writeFileSync(join(values.out, `whisper-${model}-${name}.json`), `${JSON.stringify(result, null, 2)}\n`);
    const lat = result.latency && Object.values(result.latency).map((l) => l.medianMs).join('/');
    console.log(`${model} ${name}: ${result.error ?? `load ${result.loadMs} first ${result.firstRequestMs} 5/11/28s ${lat} wer ${JSON.stringify(result.wer)} gpu ${result.gpu?.gpuSeconds}s`}`);
  }
}
