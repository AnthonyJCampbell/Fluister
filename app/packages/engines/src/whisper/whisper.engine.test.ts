// SLICES S11 (test:engine): the real whisper.cpp (pinned b5907 BLAS) on fixtures. jfk.wav with base-q5_1 within the
// manifest WER; the private recordings with small-q5_1 when both are on this machine (§8.3; base misses the Dutch
// limit, S1a). Also (D33): a non-ASCII model path is refused before anything starts, a ggml-cpu DLL planted in the
// models folder is never loaded, the cli fallback with a non-ASCII audio folder, and how quickly the warm server takes the next request after a cancel.
import {
  existsSync,
  realpathSync,
  linkSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { spawn as nodeSpawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import type { InstalledModel, Pcm, TranscribeOptions } from '@fluister/core/contracts/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENVIRONMENT_SKIPPED, getClip, requireClip } from '../../../../test-support/fixtures';
import { readWav16k, wordErrorRate } from '../vad/engine-files.test-util';
import { serverArgs } from './args';
import { freeLoopbackPort } from './server-client';
import { type AudioFiles, type SpawnFn, WhisperEngine } from './engine';
import { cachedEngineDir, cachedWhisperModel } from './real-engine.test-util';

const engineDir = cachedEngineDir();
const base = cachedWhisperModel('base-q5_1');
const small = cachedWhisperModel('small-q5_1');
const opts = (o: Partial<TranscribeOptions> = {}): TranscribeOptions => ({
  language: 'en',
  quality: 'fast',
  timeoutMs: 120_000,
  noProgressTimeoutMs: 60_000,
  ...o,
});
const never = () => new AbortController().signal;
const text = (segments: { text: string }[]) => segments.map((s) => s.text).join(' ');

function need<T>(ctx: { skip(note?: string): void }, value: T | null, what: string): T {
  if (value === null) {
    const note = `${ENVIRONMENT_SKIPPED}: ${what} not in the dev cache (npm run fetch:engine, fetch:models)`;
    console.warn(note);
    ctx.skip(note);
    throw new Error(note);
  }
  return value;
}

function serverEngine(model: { root: string }): WhisperEngine {
  return new WhisperEngine({
    mode: 'server',
    engineDir: engineDir!,
    resolveFile: (_m: InstalledModel, f: string) => path.join(model.root, f),
  });
}

let tmp: string;
beforeAll(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'fluister-whisper-engine-'));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

describe('whisper engine (real, base-q5_1, server)', () => {
  let engine: WhisperEngine | null = null;

  beforeAll(async () => {
    if (engineDir === null || base === null) return;
    engine = serverEngine(base);
    const loaded = await engine.load(base.model);
    if (!loaded.ok) throw new Error(`whisper-server did not load: ${loaded.error}`);
  }, 120_000);
  afterAll(async () => engine?.dispose());

  it('passes its self-test (version + 1 s of silence) and names the CPU variant', async (ctx) => {
    const e = need(ctx, engine, 'whisper engine or base-q5_1');
    const st = await e.selfTest();
    expect(st.ok).toBe(true);
    if (st.ok) {
      expect(st.value.cpuVariant).toMatch(/^[a-z0-9_]+$/);
      console.log(`self-test ${st.value.ms} ms, CPU variant ${st.value.cpuVariant}`);
    }
  });

  it('transcribes jfk.wav within the manifest WER, with scores per segment', async (ctx) => {
    const e = need(ctx, engine, 'whisper engine or base-q5_1');
    const clip = getClip('jfk');
    const began = Date.now();
    const r = await e.transcribe({ samples: readWav16k(requireClip(ctx, 'jfk')), sampleRate: 16000 }, opts(), never());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    console.log(`jfk (11 s), base-q5_1, warm server: ${Date.now() - began} ms`);
    expect(wordErrorRate(clip.expectedText, text(r.value.segments))).toBeLessThanOrEqual(clip.maxWer);
    expect(r.value.language).toBe('en');
    for (const s of r.value.segments) {
      expect(typeof s.noSpeechProb).toBe('number');
      expect(typeof s.avgLogprob).toBe('number');
    }
  });

  it('detects English with language auto', async (ctx) => {
    const e = need(ctx, engine, 'whisper engine or base-q5_1');
    const r = await e.transcribe(
      { samples: readWav16k(requireClip(ctx, 'jfk')), sampleRate: 16000 },
      opts({ language: 'auto' }),
      never(),
    );
    expect(r.ok && r.value.language).toBe('en');
  });

  it('takes the next request soon after a cancel (cancel closes the request)', async (ctx) => {
    const e = need(ctx, engine, 'whisper engine or base-q5_1');
    const jfk = readWav16k(requireClip(ctx, 'jfk'));
    // About 28 s of audio, the longest segment the pipeline sends.
    const long = new Int16Array(16000 * 28);
    for (let at = 0; at + jfk.length <= long.length; at += jfk.length) long.set(jfk, at);
    const short: Pcm = { samples: jfk, sampleRate: 16000 };
    const t0 = Date.now();
    expect((await e.transcribe(short, opts(), never())).ok).toBe(true);
    const baseline = Date.now() - t0;
    const ac = new AbortController();
    const pending = e.transcribe({ samples: long, sampleRate: 16000 }, opts(), ac.signal);
    setTimeout(() => ac.abort(), 1000);
    expect(await pending).toEqual({ ok: false, error: 'cancelled' });
    const t1 = Date.now();
    expect((await e.transcribe(short, opts(), never())).ok).toBe(true);
    const after = Date.now() - t1;
    console.log(`after a cancel: next 11 s request took ${after} ms (baseline ${baseline} ms)`);
  }, 180_000);

  it('gives no text, or only a short filler, for digital silence', async (ctx) => {
    const e = need(ctx, engine, 'whisper engine or base-q5_1');
    const r = await e.transcribe(
      { samples: new Int16Array(16000 * 2), sampleRate: 16000 },
      opts({ language: 'nl' }),
      never(),
    );
    expect(r.ok).toBe(true);
    // S1a: forced en can give "you" for silence; the pre-check and filter rule 4 handle that, not the engine.
    if (r.ok) expect(text(r.value.segments).length).toBeLessThan(20);
  });
});

describe('whisper engine (real, small-q5_1) on the private recordings', () => {
  let engine: WhisperEngine | null = null;
  beforeAll(async () => {
    if (engineDir === null || small === null) return;
    engine = serverEngine(small);
    const loaded = await engine.load(small.model);
    if (!loaded.ok) throw new Error(`whisper-server did not load small: ${loaded.error}`);
  }, 120_000);
  afterAll(async () => engine?.dispose());

  for (const id of ['en-5s', 'nl-5s', 'en-30s', 'nl-30s']) {
    it(`transcribes the private clip ${id} within the manifest WER`, async (ctx) => {
      const e = need(ctx, engine, 'whisper engine or small-q5_1');
      const clip = getClip(id);
      const file = requireClip(ctx, id);
      const r = await e.transcribe(
        { samples: readWav16k(file), sampleRate: 16000 },
        opts({ language: clip.language }),
        never(),
      );
      expect(r.ok).toBe(true);
      // Only the score is reported, never the text (the recordings are private).
      const wer = r.ok ? wordErrorRate(clip.expectedText, text(r.value.segments)) : 1;
      console.log(`${id}: WER ${(wer * 100).toFixed(1)} %`);
      expect(wer, `WER of ${id}`).toBeLessThanOrEqual(clip.maxWer);
    }, 180_000);
  }
});

describe('model paths and the engine folder (D33, rule 6)', () => {
  /** base-q5_1 in <tmp>/<folder>/models/base-q5_1/ (a hard link where the volume allows, else a copy). */
  function modelIn(folder: string): { root: string; dir: string; model: InstalledModel } {
    const root = path.join(tmp, folder, 'models');
    const dir = path.join(root, 'base-q5_1');
    mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, 'ggml-base-q5_1.bin');
    try {
      linkSync(base!.file, dest);
    } catch {
      try {
        copyFileSync(base!.file, dest);
      } catch {
        // already there from an earlier test
      }
    }
    return { root, dir, model: base!.model };
  }

  /** node's spawn, counting the starts and keeping each process's stderr. */
  function tappedSpawn(): { spawn: SpawnFn; starts: () => number; stderr: () => string; cwds: () => string[] } {
    let n = 0;
    const cwds: string[] = [];
    let err = '';
    return {
      spawn: (file, args, o) => {
        n++;
        cwds.push(String(o.cwd));
        const child = nodeSpawn(file, args, o);
        child.stderr?.on('data', (d: Buffer) => (err += d.toString('utf8')));
        return child;
      },
      starts: () => n,
      stderr: () => err,
      cwds: () => cwds,
    };
  }

  it('refuses a non-ASCII model path with path_unsupported and starts no process', async (ctx) => {
    need(ctx, engineDir !== null && base !== null ? true : null, 'whisper engine or base-q5_1');
    const m = modelIn('Zoë ünï');
    for (const mode of ['server', 'cli'] as const) {
      const tap = tappedSpawn();
      const audioFiles: AudioFiles = { withFile: () => Promise.reject(new Error('not used')) };
      const e = new WhisperEngine({
        mode,
        engineDir: engineDir!,
        resolveFile: (_m, f) => path.join(m.root, f),
        audioFiles,
        spawn: tap.spawn,
      });
      try {
        expect(await e.load(m.model), mode).toEqual({ ok: false, error: 'path_unsupported' });
        expect(tap.starts(), mode).toBe(0);
      } finally {
        await e.dispose();
      }
    }
  }, 60_000);

  it('never loads a ggml-cpu DLL planted in the models folder (cwd is the engine folder)', async (ctx) => {
    need(ctx, engineDir !== null && base !== null ? true : null, 'whisper engine or base-q5_1');
    const m = modelIn('planted');
    // An engine folder with only the lowest CPU variants, so every planted (higher) variant is the one this CPU
    // would pick if the models folder were searched.
    const lowest = ['ggml-cpu-x64.dll', 'ggml-cpu-sse42.dll'];
    const plain = [
      'whisper-server.exe',
      'whisper-cli.exe',
      'whisper.dll',
      'ggml.dll',
      'ggml-base.dll',
      'ggml-blas.dll',
      'libopenblas.dll',
      'SDL2.dll',
    ];
    const tempEngine = path.join(tmp, 'engine-low');
    mkdirSync(tempEngine, { recursive: true });
    for (const f of [...plain, ...lowest]) {
      if (existsSync(path.join(engineDir!, f))) copyFileSync(path.join(engineDir!, f), path.join(tempEngine, f));
    }
    const planted = readdirSync(engineDir!).filter((f) => /^ggml-cpu-.*\.dll$/i.test(f) && !lowest.includes(f));
    expect(planted.length).toBeGreaterThan(0);
    for (const dll of planted) {
      copyFileSync(path.join(engineDir!, dll), path.join(m.dir, dll));
      copyFileSync(path.join(engineDir!, dll), path.join(m.root, dll));
    }
    const modelFile = path.join(m.root, m.model.files[0]!);
    // ggml prints the path in the form of its cwd (8.3 short names under %TEMP%) or the long form; accept both.
    const inDir = (line: string, dir: string) =>
      [dir, realpathSync.native(dir)].some((d) => line.toLowerCase().includes(d.toLowerCase()));
    const loadedLines = (err: string) => err.split(/\r?\n/).filter((l) => /loaded cpu backend from/i.test(l));

    // Control: the same server started with the models folder as its cwd does pick up a planted DLL. If it does
    // not on this CPU, the test cannot tell and says so.
    const control = nodeSpawn(
      path.join(tempEngine, 'whisper-server.exe'),
      serverArgs({ modelArg: modelFile, port: await freeLoopbackPort() }),
      { cwd: m.root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let controlErr = '';
    control.stderr?.on('data', (d: Buffer) => (controlErr += d.toString('utf8')));
    const exited = new Promise<void>((resolve) => control.once('exit', () => resolve()));
    try {
      const until = Date.now() + 60_000;
      while (Date.now() < until && !/loaded cpu backend from/i.test(controlErr) && control.exitCode === null) {
        await new Promise((r) => setTimeout(r, 100));
      }
      await new Promise((r) => setTimeout(r, 1000));
    } finally {
      if (control.exitCode === null) control.kill();
      await exited;
    }
    const controlLoaded = loadedLines(controlErr);
    console.log(`control (cwd = models folder) loaded: ${controlLoaded.join(' | ')}`);
    if (!controlLoaded.some((l) => inDir(l, m.root))) {
      const note = `${ENVIRONMENT_SKIPPED}: on this CPU a planted ggml-cpu DLL is not loaded even with cwd = models folder; the test cannot fail here`;
      console.warn(note);
      ctx.skip(note);
      return;
    }

    const tap = tappedSpawn();
    const e = new WhisperEngine({
      mode: 'server',
      engineDir: tempEngine,
      resolveFile: (_m, f) => path.join(m.root, f),
      spawn: tap.spawn,
    });
    try {
      expect(await e.load(m.model)).toEqual({ ok: true, value: undefined });
      expect(tap.cwds().length).toBeGreaterThan(0);
      for (const cwd of tap.cwds()) expect(cwd).toBe(tempEngine);
      const loaded = loadedLines(tap.stderr());
      expect(loaded.length).toBeGreaterThan(0);
      expect(loaded.filter((l) => inDir(l, m.root))).toEqual([]);
      for (const l of loaded) expect(inDir(l, tempEngine), l).toBe(true);
    } finally {
      await e.dispose();
    }
  }, 180_000);

  it('cli fallback: a non-ASCII audio folder works; cwd stays the engine folder; the audio file is deleted', async (ctx) => {
    need(ctx, engineDir !== null && base !== null ? true : null, 'whisper engine or base-q5_1');
    const m = modelIn('ascii-models');
    const audioDir = path.join(tmp, 'Zoë ünï', 'audio');
    mkdirSync(audioDir, { recursive: true });
    let n = 0;
    const audioFiles: AudioFiles = {
      async withFile(bytes, use) {
        const dir = path.join(audioDir, `d${++n}`);
        mkdirSync(dir, { recursive: true });
        try {
          const file = path.join(dir, 'segment.wav');
          writeFileSync(file, bytes);
          return await use(file);
        } finally {
          rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
        }
      },
    };
    const e = new WhisperEngine({
      mode: 'cli',
      engineDir: engineDir!,
      resolveFile: (_m, f) => path.join(m.root, f),
      audioFiles,
    });
    try {
      expect(await e.load(m.model)).toEqual({ ok: true, value: undefined });
      const clip = getClip('jfk');
      const began = Date.now();
      const r = await e.transcribe(
        { samples: readWav16k(requireClip(ctx, 'jfk')), sampleRate: 16000 },
        opts({ language: 'auto' }),
        never(),
      );
      console.log(`jfk, base-q5_1, whisper-cli (load included): ${Date.now() - began} ms`);
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(wordErrorRate(clip.expectedText, text(r.value.segments))).toBeLessThanOrEqual(clip.maxWer);
        expect(r.value.language).toBe('en');
        expect(r.value.languageProbability).toBeGreaterThan(0.5);
      }
      expect(readdirSync(audioDir)).toEqual([]);
      const st = await e.selfTest();
      expect(st.ok && st.value.cpuVariant).toMatch(/^[a-z0-9_]+$/);
    } finally {
      await e.dispose();
    }
  }, 180_000);
});
