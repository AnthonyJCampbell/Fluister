// SLICES S16 "Done when": a corrupt or missing VAD model is refused before sherpa sees it (SPEC §4.4.4, D29), and
// every VAD exception is caught, logged as an error and turned into transcribe_failed while the app keeps running.
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Transcriber, Vad, VadStream } from '@fluister/core/contracts/ports';
import { FakeLogger, FakeTranscriber } from '@fluister/core/contracts/fakes/index';
import type { SherpaVadModule } from '@fluister/engines/vad/index';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeHasher } from '../adapters/hasher';
import { createVadWatch, openCheckedVad } from './vad-guard';

const GOOD = Buffer.from('silero model bytes for the test');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fluister-vad-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A sherpa module whose Vad constructor records that sherpa saw the model. */
function spySherpa() {
  const seen: string[] = [];
  const load = vi.fn((): SherpaVadModule => ({
    Vad: class {
      constructor(config: { sileroVad: { model: string } }) {
        seen.push(config.sileroVad.model);
      }
      acceptWaveform() {}
      isEmpty() {
        return true;
      }
      isDetected() {
        return false;
      }
      front() {
        return { start: 0, samples: new Float32Array(0) };
      }
      pop() {}
      flush() {}
    } as unknown as SherpaVadModule['Vad'],
  }));
  return { load, seen };
}

describe('openCheckedVad: the model is checked against its catalogue SHA-256 first', () => {
  it('a good model opens and sherpa gets it', async () => {
    const file = path.join(dir, 'silero_vad.onnx');
    await writeFile(file, GOOD);
    const sherpa = spySherpa();
    const r = await openCheckedVad({
      modelPath: file,
      expected: { sha256: sha(GOOD), size: GOOD.length },
      hasher: new NodeHasher(),
      sherpa: sherpa.load,
    });
    expect(r.ok).toBe(true);
    expect(sherpa.seen).toEqual([file]); // the self-test at start-up
    if (r.ok) await r.value.createStream();
    expect(sherpa.seen).toEqual([file, file]);
  });

  it('a sherpa that cannot construct the VAD fails the self-test: engine_failed', async () => {
    const file = path.join(dir, 'silero_vad.onnx');
    await writeFile(file, GOOD);
    const r = await openCheckedVad({
      modelPath: file,
      expected: { sha256: sha(GOOD), size: GOOD.length },
      hasher: new NodeHasher(),
      sherpa: () => ({
        Vad: class {
          constructor() {
            throw new Error('native VAD failure');
          }
        } as unknown as SherpaVadModule['Vad'],
      }),
    });
    expect(r).toEqual({ ok: false, error: 'engine_failed' });
  });

  it('a missing model → model_invalid; sherpa is never loaded', async () => {
    const sherpa = spySherpa();
    const r = await openCheckedVad({
      modelPath: path.join(dir, 'missing.onnx'),
      expected: { sha256: sha(GOOD), size: GOOD.length },
      hasher: new NodeHasher(),
      sherpa: sherpa.load,
    });
    expect(r).toEqual({ ok: false, error: 'model_invalid' });
    expect(sherpa.load).not.toHaveBeenCalled();
    expect(sherpa.seen).toEqual([]);
  });

  it('a corrupt model (same size, other bytes) → model_invalid; sherpa is never loaded', async () => {
    const file = path.join(dir, 'silero_vad.onnx');
    const bad = Buffer.from(GOOD);
    bad[0] = bad[0]! ^ 0xff;
    await writeFile(file, bad);
    const sherpa = spySherpa();
    const r = await openCheckedVad({
      modelPath: file,
      expected: { sha256: sha(GOOD), size: GOOD.length },
      hasher: new NodeHasher(),
      sherpa: sherpa.load,
    });
    expect(r).toEqual({ ok: false, error: 'model_invalid' });
    expect(sherpa.load).not.toHaveBeenCalled();
  });

  it('a truncated model → model_invalid without hashing the rest', async () => {
    const file = path.join(dir, 'silero_vad.onnx');
    await writeFile(file, GOOD.subarray(0, 4));
    const sherpa = spySherpa();
    const r = await openCheckedVad({
      modelPath: file,
      expected: { sha256: sha(GOOD), size: GOOD.length },
      hasher: new NodeHasher(),
      sherpa: sherpa.load,
    });
    expect(r).toEqual({ ok: false, error: 'model_invalid' });
    expect(sherpa.load).not.toHaveBeenCalled();
  });

  it('a model replaced after the check is checked again before the next stream', async () => {
    const file = path.join(dir, 'silero_vad.onnx');
    await writeFile(file, GOOD);
    const sherpa = spySherpa();
    const r = await openCheckedVad({
      modelPath: file,
      expected: { sha256: sha(GOOD), size: GOOD.length },
      hasher: new NodeHasher(),
      sherpa: sherpa.load,
    });
    if (!r.ok) throw new Error('expected ok');
    await writeFile(file, Buffer.from('something else entirely, longer than before'));
    await expect(r.value.createStream()).rejects.toThrow();
    expect(sherpa.seen).toEqual([file]); // only the self-test, before the file was replaced
  });
});

/** A VAD whose stream throws where it is told to. */
function throwingVad(where: 'create' | 'push' | 'flush'): Vad {
  return {
    async createStream(): Promise<VadStream> {
      if (where === 'create') throw new Error('native VAD failure');
      return {
        push: () => {
          if (where === 'push') throw new Error('native VAD failure');
          return [];
        },
        flush: () => {
          if (where === 'flush') throw new Error('native VAD failure');
          return [];
        },
        dispose: () => undefined,
      };
    },
  };
}

/** A transcriber that, like the pipeline, uses the VAD it was given and reports success. */
function vadUsingTranscriber(vad: Vad): Transcriber {
  let stream: Promise<VadStream | null> = Promise.resolve(null);
  return {
    begin() {
      stream = vad.createStream().catch(() => null);
    },
    push(samples) {
      void stream.then((s) => s?.push(samples));
    },
    async finish() {
      const s = await stream;
      s?.flush();
      return { ok: true, value: { text: 'hello', language: 'en', cutShort: null } };
    },
    abort() {},
    lastSpeechAt: () => null,
  };
}

describe('createVadWatch: VAD exceptions end the dictation with crashed (→ transcribe_failed)', () => {
  for (const where of ['create', 'push', 'flush'] as const) {
    it(`an exception in ${where} is caught, logged as an error, and finish says crashed`, async () => {
      const logger = new FakeLogger();
      const watch = createVadWatch(logger);
      const t = watch.transcriber(vadUsingTranscriber(watch.vad(throwingVad(where))));
      t.begin('d1', { language: 'en', quality: 'fast', live: true });
      t.push(new Int16Array(1600));
      await new Promise((r) => setImmediate(r));
      const r = await t.finish(new AbortController().signal);
      expect(r).toEqual({ ok: false, error: 'crashed' });
      expect(logger.records.some((rec) => rec.kind === 'error' && rec.code === 'transcribe_failed')).toBe(true);
    });
  }

  it('the next dictation after a VAD error works again', async () => {
    const logger = new FakeLogger();
    const watch = createVadWatch(logger);
    let fail = true;
    const healthy: Vad = { createStream: async () => ({ push: () => [], flush: () => [], dispose: () => undefined }) };
    const vad: Vad = { createStream: () => (fail ? throwingVad('create') : healthy).createStream() };
    const t = watch.transcriber(vadUsingTranscriber(watch.vad(vad)));
    t.begin('d1', { language: 'en', quality: 'fast', live: true });
    expect(await t.finish(new AbortController().signal)).toEqual({ ok: false, error: 'crashed' });
    fail = false;
    t.begin('d2', { language: 'en', quality: 'fast', live: true });
    expect(await t.finish(new AbortController().signal)).toEqual({
      ok: true,
      value: { text: 'hello', language: 'en', cutShort: null },
    });
  });

  it('a finish that throws is caught too, and becomes crashed', async () => {
    const watch = createVadWatch(new FakeLogger());
    const inner = new FakeTranscriber();
    inner.finish = () => Promise.reject(new Error('boom'));
    const t = watch.transcriber(inner);
    t.begin('d1', { language: 'en', quality: 'fast', live: false });
    expect(await t.finish(new AbortController().signal)).toEqual({ ok: false, error: 'crashed' });
  });

  it('without a VAD error the inner result passes through unchanged', async () => {
    const watch = createVadWatch(new FakeLogger());
    const inner = new FakeTranscriber();
    const t = watch.transcriber(inner);
    t.begin('d1', { language: 'en', quality: 'fast', live: false });
    expect(await t.finish(new AbortController().signal)).toEqual({
      ok: true,
      value: { text: 'Hello from the fake.', language: 'en', cutShort: null },
    });
  });
});
