// whisper.cpp through one interface, in two modes:
//  - server: a warm whisper-server on 127.0.0.1, audio posted from memory as WAV bytes (SPEC §4.4.3);
//  - cli:    whisper-cli per run, audio written to a scratch folder and deleted afterwards (the fallback).
// Both spawn by absolute path, shell: false, cwd = the engine folder, GGML_* removed from the environment.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { SCRATCH } from './paths.mjs';
import { encodeWav } from './wav.mjs';

export const QUALITY = Object.freeze({ fast: { beam: 2, best: 2 }, accurate: { beam: 5, best: 5 } });

export function cleanEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !k.toUpperCase().startsWith('GGML_')));
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Turns whisper's verbose_json (server) or -ojf JSON (cli) into the contract's Transcript shape. */
export function parseVerboseJson(json) {
  if (Array.isArray(json.transcription)) { // whisper-cli -oj / -ojf
    return {
      language: json.result?.language ?? null,
      languageProbability: null,
      languageProbabilities: null,
      segments: json.transcription.map((s) => ({ text: s.text.trim() })),
    };
  }
  // verbose_json: `language` is a full name ("english"), `language_probabilities` is keyed by code ("en").
  const probs = json.language_probabilities ?? null;
  const top = probs ? Object.entries(probs).sort((a, b) => b[1] - a[1])[0] ?? null : null;
  return {
    language: top ? top[0] : json.language ?? null,
    languageName: json.language ?? null,
    languageProbability: top ? top[1] : null,
    languageProbabilities: probs,
    segments: (json.segments ?? []).map((s) => ({
      text: String(s.text ?? '').trim(),
      noSpeechProb: s.no_speech_prob,
      avgLogprob: s.avg_logprob,
    })),
  };
}

export const joinText = (transcript) => transcript.segments.map((s) => s.text).filter(Boolean).join(' ').trim();

export function serverArgs({ model, threads, port, extra = [] }) {
  return ['-m', model, '-t', String(threads), '--host', '127.0.0.1', '--port', String(port), '--suppress-nst', ...extra];
}

export async function startServer({ exeDir, model, threads = 4, extra = [], readyTimeoutMs = 120000, cwd = exeDir }) {
  const port = await freePort();
  const began = performance.now();
  const child = spawn(join(exeDir, 'whisper-server.exe'), serverArgs({ model, threads, port, extra }), {
    cwd, env: cleanEnv(), shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  const keep = (d) => { log = (log + d.toString()).slice(-20000); };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  let exited = null;
  child.once('exit', (code) => { exited = code ?? -1; });
  const base = `http://127.0.0.1:${port}`;
  for (;;) {
    if (exited !== null) throw new Error(`whisper-server exited (${exited}) before it was ready:\n${log.slice(-2000)}`);
    if (performance.now() - began > readyTimeoutMs) { child.kill(); throw new Error('whisper-server not ready in time'); }
    try {
      const res = await fetch(`${base}/`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) break;
    } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  const loadMs = Math.round(performance.now() - began);
  return {
    mode: 'server', port, pid: child.pid, loadMs, log: () => log,
    async transcribe(int16, { language = 'en', quality = 'fast', audioCtx = 0, signal } = {}) {
      const form = new FormData();
      form.append('file', new Blob([encodeWav(int16)], { type: 'audio/wav' }), 'audio.wav');
      form.append('response_format', 'verbose_json');
      form.append('language', language);
      form.append('temperature', '0');
      form.append('beam_size', String(QUALITY[quality].beam));
      form.append('best_of', String(QUALITY[quality].best));
      form.append('suppress_non_speech', 'true');
      if (audioCtx) form.append('audio_ctx', String(audioCtx));
      const start = performance.now();
      const res = await fetch(`${base}/inference`, { method: 'POST', body: form, signal });
      const raw = await res.text();
      const ms = Math.round(performance.now() - start);
      if (!res.ok) throw new Error(`whisper-server HTTP ${res.status}`);
      const json = JSON.parse(raw);
      const transcript = parseVerboseJson(json);
      return { ms, transcript, text: joinText(transcript), raw: json };
    },
    async stop() {
      if (exited !== null) return;
      const done = new Promise((r) => child.once('exit', r));
      child.kill();
      await done;
    },
  };
}

export function cliArgs({ model, threads, language, quality, audioCtx, wavPath, outBase, extra = [] }) {
  const q = QUALITY[quality];
  return ['-m', model, '-f', wavPath, '-l', language, '-t', String(threads), '-bs', String(q.beam), '-bo', String(q.best),
    '--suppress-nst', '-np', '-ojf', '-of', outBase, ...(audioCtx ? ['-ac', String(audioCtx)] : []), ...extra];
}

export function runCli({ exeDir, args, signal, cwd = exeDir }) {
  return new Promise((resolve, reject) => {
    const child = spawn(join(exeDir, 'whisper-cli.exe'), args, {
      cwd, env: cleanEnv(), shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal,
    });
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    child.stdout.on('data', (d) => { stdout = Buffer.concat([stdout, d]); });
    child.stderr.on('data', (d) => { stderr = Buffer.concat([stderr, d]); });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, stdout, stderr }));
  });
}

/** whisper-cli per run. The audio file lives in its own scratch folder, deleted in a finally (SPEC §2.3). */
export function cliEngine({ exeDir, model, threads = 4 }) {
  return {
    mode: 'cli', loadMs: null,
    async transcribe(int16, { language = 'en', quality = 'fast', audioCtx = 0, signal } = {}) {
      mkdirSync(SCRATCH, { recursive: true });
      const dir = mkdtempSync(join(SCRATCH, 'cli-'));
      try {
        const wavPath = join(dir, 'audio.wav');
        const outBase = join(dir, 'out');
        writeFileSync(wavPath, encodeWav(int16));
        const start = performance.now();
        const { code, stderr } = await runCli({ exeDir, args: cliArgs({ model, threads, language, quality, audioCtx, wavPath, outBase }), signal });
        const ms = Math.round(performance.now() - start);
        if (code !== 0) throw new Error(`whisper-cli exited ${code}: ${stderr.toString().slice(-500)}`);
        const json = JSON.parse(readFileSync(`${outBase}.json`, 'utf8'));
        const transcript = parseVerboseJson(json);
        return { ms, transcript, text: joinText(transcript), raw: json };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    async stop() {},
  };
}
