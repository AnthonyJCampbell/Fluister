// SLICES S11: the Whisper engine against fake binaries (SPEC §4.4.3, §8.3): a fake whisper-server and fake-whisper.mjs
// for the cli fallback. Language always passed, timeout, no-progress, cancel, crash, garbage output; plus the process
// rules (cwd, -m, no GGML_*), progress, self-test, restart and dispose.
import path from 'node:path';
import type { Pcm, TranscribeOptions } from '@fluister/core/contracts/engine';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WhisperEngine } from './engine';
import { eventually, isRunning, makeRig, type Rig, samePath } from './whisper.fake-binary.test-util';

const speech: Pcm = {
  samples: Int16Array.from({ length: 16000 }, (_, i) => Math.round(8000 * Math.sin(i / 5))),
  sampleRate: 16000,
};
const opts = (o: Partial<TranscribeOptions> = {}): TranscribeOptions => ({
  language: 'en',
  quality: 'fast',
  timeoutMs: 20_000,
  noProgressTimeoutMs: 20_000,
  ...o,
});
const never = () => new AbortController().signal;
const flag = (argv: string[], name: string) => argv[argv.indexOf(name) + 1];

let rig: Rig;
let engine: WhisperEngine | null = null;

beforeEach(() => {
  rig = makeRig();
});

afterEach(async () => {
  await engine?.dispose();
  engine = null;
  rig.cleanup();
});

async function serverEngine(extra: Parameters<Rig['options']>[0] = {}) {
  engine = new WhisperEngine(rig.options(extra));
  const loaded = await engine.load(rig.model);
  expect(loaded).toEqual({ ok: true, value: undefined });
  return engine;
}

describe('samePath (issue 108)', () => {
  it('treats a linked folder and its target as the same; another folder is not', () => {
    // As on macOS, where a child reports /private/var/... for a cwd under the /var link.
    const real = path.join(rig.root, 'engine-real');
    expect(samePath(real, rig.engineDir)).toBe(true);
    expect(samePath(rig.engineDir, real)).toBe(true);
    expect(samePath(rig.engineDir, rig.modelDir)).toBe(false);
    if (process.platform === 'win32') expect(samePath(real.toUpperCase(), rig.engineDir)).toBe(true);
  });
});

describe('Whisper engine, server mode (fake whisper-server)', () => {
  it('starts one warm server with the process rules of §4.4.3', async () => {
    await serverEngine();
    const starts = rig.starts();
    expect(starts).toHaveLength(1);
    const s = starts[0]!;
    // D33, rule 6: cwd = the engine folder (never the user-writable models folder), -m = the absolute model path.
    expect(samePath(s.cwd, rig.engineDir), `${s.cwd} is not ${rig.engineDir}`).toBe(true);
    expect(flag(s.argv, '-m')).toBe(rig.modelFile);
    expect(s.modelFound).toBe(true);
    expect(flag(s.argv, '--host')).toBe('127.0.0.1');
    expect(s.argv).toContain('-nlp');
    expect(s.ggmlVars).toEqual([]);
  });

  it('refuses a model path outside printable ASCII with path_unsupported, and starts nothing (D33)', async () => {
    const zoe = makeRig('Zoë ünï');
    try {
      for (const mode of ['server', 'cli'] as const) {
        const e = new WhisperEngine(zoe.options({ mode }));
        expect(await e.load(zoe.model), mode).toEqual({ ok: false, error: 'path_unsupported' });
        expect(await e.transcribe(speech, opts(), never())).toEqual({ ok: false, error: 'model_invalid' });
        await e.dispose();
      }
      expect(zoe.starts()).toHaveLength(0);
      expect(zoe.cliRuns()).toHaveLength(0);
    } finally {
      zoe.cleanup();
    }
  });

  it('always passes the language, and posts the audio as WAV', async () => {
    const e = await serverEngine();
    for (const language of ['en', 'nl', 'auto'] as const) {
      for (const quality of ['fast', 'accurate'] as const) {
        const r = await e.transcribe(speech, opts({ language, quality }), never());
        expect(r.ok, `${language}/${quality}`).toBe(true);
      }
    }
    const reqs = rig.requests();
    expect(reqs.map((r) => r.fields['language'])).toEqual(['en', 'en', 'nl', 'nl', 'auto', 'auto']);
    expect(reqs.map((r) => r.fields['beam_size'])).toEqual(['2', '5', '2', '5', '2', '5']);
    expect(reqs.every((r) => r.wav && r.fields['response_format'] === 'verbose_json')).toBe(true);
  });

  it('returns segments with scores; the forced language, or the detected one for auto', async () => {
    const e = await serverEngine();
    rig.control({ text: 'Ik heb één idee voor het café.', detected: 'dutch' });
    const forced = await e.transcribe(speech, opts({ language: 'en' }), never());
    expect(forced).toEqual({
      ok: true,
      value: {
        language: 'en',
        speechMs: null,
        segments: [{ text: 'Ik heb één idee voor het café.', noSpeechProb: 0.05, avgLogprob: -0.2 }],
      },
    });
    const auto = await e.transcribe(speech, opts({ language: 'auto' }), never());
    expect(auto.ok && auto.value.language).toBe('nl');
  });

  it('reports progress from the server, rising, within 0..1', async () => {
    const e = await serverEngine();
    rig.control({ progress: true, sleepMs: 200 });
    const seen: number[] = [];
    const r = await e.transcribe(speech, opts({ onProgress: (f) => seen.push(f) }), never());
    expect(r.ok).toBe(true);
    expect(seen).toEqual([0.25, 0.5, 0.75, 1]);
  });

  it('timeout: gives up at the deadline even while progress comes in, and replaces the server', async () => {
    const e = await serverEngine();
    rig.control({ mode: 'busy' });
    const began = Date.now();
    const r = await e.transcribe(speech, opts({ timeoutMs: 600, noProgressTimeoutMs: 10_000 }), never());
    expect(r).toEqual({ ok: false, error: 'timeout' });
    expect(Date.now() - began).toBeLessThan(5000);
    const first = rig.starts()[0]!.pid;
    expect(await eventually(() => !isRunning(first))).toBe(true);
    rig.control({});
    expect((await e.transcribe(speech, opts(), never())).ok).toBe(true);
    expect(rig.starts()).toHaveLength(2);
  });

  it('no-progress: gives up when progress stops, and replaces the server', async () => {
    const e = await serverEngine();
    rig.control({ mode: 'quiet' });
    const r = await e.transcribe(speech, opts({ timeoutMs: 20_000, noProgressTimeoutMs: 400 }), never());
    expect(r).toEqual({ ok: false, error: 'no_progress' });
    rig.control({});
    expect((await e.transcribe(speech, opts(), never())).ok).toBe(true);
    expect(rig.starts()).toHaveLength(2);
  });

  it('cancel: closes the request at once and keeps the warm server', async () => {
    const e = await serverEngine();
    rig.control({ sleepMs: 5000, progress: true });
    const ac = new AbortController();
    const pending = e.transcribe(speech, opts(), ac.signal);
    expect(await eventually(() => rig.requests().length === 1)).toBe(true);
    const began = Date.now();
    ac.abort();
    expect(await pending).toEqual({ ok: false, error: 'cancelled' });
    expect(Date.now() - began).toBeLessThan(1000);
    expect(await eventually(() => rig.closedRequests() === 1)).toBe(true);
    rig.control({});
    expect((await e.transcribe(speech, opts(), never())).ok).toBe(true);
    expect(rig.starts()).toHaveLength(1);
  });

  it('cancel before the request starts: nothing reaches the server', async () => {
    const e = await serverEngine();
    const ac = new AbortController();
    ac.abort();
    expect(await e.transcribe(speech, opts(), ac.signal)).toEqual({ ok: false, error: 'cancelled' });
    // A request cancelled while it waits behind another one never starts either.
    rig.control({ sleepMs: 500 });
    const first = e.transcribe(speech, opts(), never());
    const ac2 = new AbortController();
    const second = e.transcribe(speech, opts(), ac2.signal);
    ac2.abort();
    expect(await second).toEqual({ ok: false, error: 'cancelled' });
    expect((await first).ok).toBe(true);
    expect(rig.requests()).toHaveLength(1);
  });

  it('crash: the server dies mid-request → crashed; a fresh server starts by itself', async () => {
    const e = await serverEngine();
    rig.control({ mode: 'crash', exitCode: 3 });
    expect(await e.transcribe(speech, opts(), never())).toEqual({ ok: false, error: 'crashed' });
    rig.control({});
    expect(await eventually(() => rig.starts().length === 2)).toBe(true);
    expect((await e.transcribe(speech, opts(), never())).ok).toBe(true);
  });

  it('garbage output or an HTTP error → crashed, and the next request still works', async () => {
    const e = await serverEngine();
    rig.control({ mode: 'garbage' });
    expect(await e.transcribe(speech, opts(), never())).toEqual({ ok: false, error: 'crashed' });
    rig.control({ mode: 'status500' });
    expect(await e.transcribe(speech, opts(), never())).toEqual({ ok: false, error: 'crashed' });
    rig.control({});
    expect((await e.transcribe(speech, opts(), never())).ok).toBe(true);
  });

  it('gives no segments for empty text (silence)', async () => {
    const e = await serverEngine();
    rig.control({ text: '' });
    const r = await e.transcribe(speech, opts(), never());
    expect(r.ok && r.value.segments).toEqual([]);
  });

  it('self-test: the version and 1 s of silence; reports the CPU variant, never a path', async () => {
    const e = await serverEngine();
    const st = await e.selfTest();
    expect(st.ok).toBe(true);
    if (!st.ok) return;
    expect(st.value.cpuVariant).toBe('haswell');
    expect(st.value.ms).toBeGreaterThanOrEqual(0);
    expect(rig.cliRuns().map((r) => r.argv)).toEqual([['--version']]);
    expect(rig.requests().at(-1)?.fields['language']).toBe('en');
  });

  it('load: a model the server cannot load → model_invalid', async () => {
    engine = new WhisperEngine(rig.options({ env: { FAKE_SERVER_START: 'fail-model' } }));
    expect(await engine.load(rig.model)).toEqual({ ok: false, error: 'model_invalid' });
    expect(await engine.transcribe(speech, opts(), never())).toEqual({ ok: false, error: 'model_invalid' });
  });

  it('load: a server that dies at start → crashed; one that never gets ready → timeout', async () => {
    engine = new WhisperEngine(rig.options({ env: { FAKE_SERVER_START: 'die' } }));
    expect(await engine.load(rig.model)).toEqual({ ok: false, error: 'crashed' });
    await engine.dispose();
    engine = new WhisperEngine(rig.options({ env: { FAKE_SERVER_START: 'never-ready' }, readyTimeoutMs: 800 }));
    expect(await engine.load(rig.model)).toEqual({ ok: false, error: 'timeout' });
    const pid = rig.starts().at(-1)!.pid;
    expect(await eventually(() => !isRunning(pid))).toBe(true);
  });

  it('a spawn that throws synchronously → load resolves crashed (the start attempt never rejects)', async () => {
    engine = new WhisperEngine(
      rig.options({
        spawn: () => {
          throw new Error('spawn EPERM');
        },
      }),
    );
    expect(await engine.load(rig.model)).toEqual({ ok: false, error: 'crashed' });
  });

  it('a server that dies after every ready: 3 restarts (4 spawns), then none until the next transcribe', async () => {
    engine = new WhisperEngine(rig.options({ env: { FAKE_SERVER_START: 'die-after-ready' } }));
    expect(await engine.load(rig.model)).toEqual({ ok: true, value: undefined });
    expect(await eventually(() => rig.starts().length === 4)).toBe(true);
    await new Promise((r) => setTimeout(r, 1000));
    expect(rig.starts()).toHaveLength(4);
    await engine.transcribe(speech, opts(), never());
    expect(await eventually(() => rig.starts().length >= 5)).toBe(true);
  });

  it('load: wrong engine, wrong or missing files → model_invalid; no engine → engine_missing', async () => {
    engine = new WhisperEngine(rig.options());
    expect(await engine.load({ ...rig.model, engine: 'parakeet' })).toEqual({ ok: false, error: 'model_invalid' });
    expect(await engine.load({ ...rig.model, files: [] })).toEqual({ ok: false, error: 'model_invalid' });
    expect(await engine.load({ ...rig.model, files: ['base-q5_1/missing.bin'] })).toEqual({
      ok: false,
      error: 'model_invalid',
    });
    const noEngine = new WhisperEngine(rig.options({ engineDir: path.join(rig.root, 'nowhere') }));
    expect(await noEngine.load(rig.model)).toEqual({ ok: false, error: 'engine_missing' });
    expect(rig.starts()).toHaveLength(0);
  });

  it('a model change restarts the server; dispose kills it', async () => {
    const e = await serverEngine();
    const first = rig.starts()[0]!.pid;
    expect((await e.load(rig.model)).ok).toBe(true);
    expect(await eventually(() => !isRunning(first))).toBe(true);
    const second = rig.starts()[1]!.pid;
    await e.dispose();
    expect(await eventually(() => !isRunning(second))).toBe(true);
    expect(await e.transcribe(speech, opts(), never())).toEqual({ ok: false, error: 'model_invalid' });
  });
});

describe('Whisper engine, cli fallback (fake-whisper.mjs)', () => {
  async function cliEngine(env: Record<string, string> = {}) {
    engine = new WhisperEngine(rig.options({ mode: 'cli', env }));
    expect(await engine.load(rig.model)).toEqual({ ok: true, value: undefined });
    return engine;
  }

  it('always passes the language; cwd, -m and GGML_* as in server mode; nothing warm', async () => {
    const e = await cliEngine();
    for (const language of ['en', 'nl', 'auto'] as const)
      expect((await e.transcribe(speech, opts({ language }), never())).ok).toBe(true);
    const runs = rig.cliRuns();
    expect(runs.map((r) => flag(r.argv, '-l'))).toEqual(['en', 'nl', 'auto']);
    for (const r of runs) {
      expect(samePath(r.cwd, rig.engineDir), `${r.cwd} is not ${rig.engineDir}`).toBe(true);
      expect(flag(r.argv, '-m')).toBe(rig.modelFile);
      expect(r.ggmlVars).toEqual([]);
    }
    expect(rig.starts()).toHaveLength(0);
  });

  it('writes each segment to its own audio folder and deletes it afterwards', async () => {
    const e = await cliEngine();
    const r = await e.transcribe(speech, opts(), never());
    expect(r.ok && r.value.segments.map((s) => s.text)).toEqual([
      'And so my fellow Americans, ask not what your country can do for you, ask what you can do for your country.',
    ]);
    expect(flag(rig.cliRuns()[0]!.argv, '-f')).toBe(rig.audioFiles.written[0]);
    expect(rig.audioFiles.left()).toEqual([]);
  });

  it('reports progress from stderr', async () => {
    const e = await cliEngine({ FAKE_WHISPER_PROGRESS: '1', FAKE_WHISPER_SLEEP_MS: '200' });
    const seen: number[] = [];
    expect((await e.transcribe(speech, opts({ onProgress: (f) => seen.push(f) }), never())).ok).toBe(true);
    expect(seen).toEqual([0.25, 0.5, 0.75, 1]);
  });

  it('timeout: kills the run at the deadline; the audio folder is gone', async () => {
    const e = await cliEngine({ FAKE_WHISPER_MODE: 'hang', FAKE_WHISPER_PROGRESS: '1' });
    expect(await e.transcribe(speech, opts({ timeoutMs: 500, noProgressTimeoutMs: 10_000 }), never())).toEqual({
      ok: false,
      error: 'timeout',
    });
    expect(rig.audioFiles.left()).toEqual([]);
  });

  it('no-progress: kills a run that stops reporting progress', async () => {
    const e = await cliEngine({ FAKE_WHISPER_MODE: 'hang', FAKE_WHISPER_PROGRESS: '1' });
    expect(await e.transcribe(speech, opts({ timeoutMs: 20_000, noProgressTimeoutMs: 400 }), never())).toEqual({
      ok: false,
      error: 'no_progress',
    });
    expect(rig.audioFiles.left()).toEqual([]);
  });

  it('cancel: kills the run at once; the audio folder is gone', async () => {
    const e = await cliEngine({ FAKE_WHISPER_SLEEP_MS: '5000' });
    const ac = new AbortController();
    const pending = e.transcribe(speech, opts(), ac.signal);
    expect(await eventually(() => rig.cliRuns().length === 1)).toBe(true);
    const began = Date.now();
    ac.abort();
    expect(await pending).toEqual({ ok: false, error: 'cancelled' });
    expect(Date.now() - began).toBeLessThan(2000);
    expect(rig.audioFiles.left()).toEqual([]);
  });

  it('crash (exit code of a crash, error on stderr) → crashed', async () => {
    const e = await cliEngine({ FAKE_WHISPER_MODE: 'fail', FAKE_WHISPER_EXIT_CODE: '3' });
    expect(await e.transcribe(speech, opts(), never())).toEqual({ ok: false, error: 'crashed' });
    expect(rig.audioFiles.left()).toEqual([]);
  });

  it('garbage output → crashed', async () => {
    const e = await cliEngine();
    rig.useGarbageCli(true);
    expect(await e.transcribe(speech, opts(), never())).toEqual({ ok: false, error: 'crashed' });
  });

  it('self-test: version and 1 s of silence through the cli', async () => {
    const e = await cliEngine();
    const st = await e.selfTest();
    expect(st.ok).toBe(true);
    expect(rig.cliRuns().map((r) => r.argv[0])).toEqual(['--version', '-m']);
  });

  it('refuses to start without an audio folder', () => {
    expect(() => new WhisperEngine({ ...rig.options({ mode: 'cli' }), audioFiles: undefined })).toThrow();
  });
});
