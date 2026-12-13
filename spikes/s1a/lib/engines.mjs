// Every candidate behind one interface:
//   start() -> { loadMs }, transcribe(int16, { language, quality, audioCtx }) -> { ms, text, language,
//   languageProbability, segments }, peakMemoryMb(), stop().
// `ms` is measured by the bench around the call (audio in -> text out), not reported by the engine.
import { execFileSync, fork } from 'node:child_process';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { S1D_DIR, engineDir, whisperModelPath } from './paths.mjs';
import { cliEngine, startServer } from './whisper.mjs';

/** Current and peak working set of a Windows process in MB ({ rssMb, peakMb }), nulls if unreadable. */
export function workingSetMb(pid) {
  if (process.platform !== 'win32' || !pid) return { rssMb: null, peakMb: null };
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command',
      `$p = Get-Process -Id ${Number(pid)}; "$($p.WorkingSet64) $($p.PeakWorkingSet64)"`], { encoding: 'utf8' });
    const [rss, peak] = out.trim().split(/\s+/).map((n) => Math.round(Number(n) / 1048576));
    return { rssMb: rss, peakMb: peak };
  } catch { return { rssMb: null, peakMb: null }; }
}

export const peakWorkingSetMb = (pid) => workingSetMb(pid).peakMb;

/**
 * Whisper via a warm server or per-run cli.
 * `audioCtx` per call: 0 = full 30 s window; 'auto' = sized to the clip (SPEC §4.4.1, short clips only).
 */
export function whisperCandidate({ tag, variant, modelId, modelFile, threads, mode }) {
  const exeDir = join(engineDir(tag, variant), 'Release');
  const model = whisperModelPath(modelFile);
  let engine = null;
  return {
    id: `whisper-${mode}/${variant}/${modelId}/t${threads}`,
    engine: 'whisper', mode, variant, model: modelId, threads,
    async start() {
      const began = performance.now();
      engine = mode === 'server' ? await startServer({ exeDir, model, threads }) : cliEngine({ exeDir, model, threads });
      return { loadMs: engine.loadMs ?? Math.round(performance.now() - began) };
    },
    async transcribe(int16, { language, quality = 'fast', audioCtx = 0 }) {
      const ac = audioCtx === 'auto' ? audioCtxFor(int16.length) : audioCtx;
      const start = performance.now();
      const r = await engine.transcribe(int16, { language, quality, audioCtx: ac });
      return {
        ms: Math.round(performance.now() - start), text: r.text, language: r.transcript.language,
        languageProbability: r.transcript.languageProbability, segments: r.transcript.segments,
      };
    },
    peakMemoryMb: () => (engine?.pid ? peakWorkingSetMb(engine.pid) : null),
    memoryMb: () => (engine?.pid ? workingSetMb(engine.pid) : { rssMb: null, peakMb: null }),
    stop: () => engine?.stop(),
  };
}

/** Encoder frames for the clip (50 per second) plus 1 s of headroom, capped at the full 1500. */
export const audioCtxFor = (samples) => Math.min(1500, Math.ceil((samples / 16000 + 1) * 50));

export function parakeetCandidate({ threads, s1dDir = S1D_DIR }) {
  let child = null;
  let seq = 0;
  let lastPeak = null;
  let lastRss = null;
  const pending = new Map();
  return {
    id: `parakeet/int8/t${threads}`, engine: 'parakeet', mode: 'host', variant: 'cpu', model: 'parakeet-tdt-0.6b-v3-int8', threads,
    start() {
      return new Promise((resolve, reject) => {
        child = fork(new URL('./parakeet-worker.mjs', import.meta.url), [], {
          env: { ...process.env, S1D_DIR: s1dDir, PARAKEET_THREADS: String(threads) }, serialization: 'advanced',
        });
        child.once('error', reject);
        child.once('exit', (code) => {
          for (const p of pending.values()) p.reject(new Error(`parakeet worker exited (${code})`));
          pending.clear();
        });
        child.on('message', (m) => {
          if (m.ready) { resolve({ loadMs: m.loadMs }); return; }
          const p = pending.get(m.id);
          if (!p) return;
          pending.delete(m.id);
          if (m.error) p.reject(new Error(m.error)); else { lastPeak = m.peakMb; lastRss = m.rssMb; p.resolve(m); }
        });
      });
    },
    async transcribe(int16) { // Parakeet cannot be forced to a language (S1d), so `language` is ignored
      const start = performance.now();
      const id = (seq += 1);
      const m = await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        child.send({ id, samples: int16 });
      });
      return { ms: Math.round(performance.now() - start), text: m.text, language: m.language, languageProbability: null, segments: [{ text: m.text }] };
    },
    peakMemoryMb: () => lastPeak,
    memoryMb: () => ({ rssMb: lastRss, peakMb: lastPeak }),
    async stop() {
      if (!child || child.exitCode !== null) return;
      const done = new Promise((r) => child.once('exit', r));
      child.kill();
      await done;
    },
  };
}
