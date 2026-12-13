// S30c (SLICES Done when; SPEC §4.4.2 step 2, D30): the Transcriber with the real Silero VAD from the dev cache.
// The S1d quiet set (jfk.wav scaled to a −30, −40 and −45 dBFS peak) keeps at least 90 % of the speech the −3 dBFS
// original gets; a −1 dBFS click 100 ms before quiet speech does not stop it being found; noise at −60 dBFS RMS
// stays under 250 ms of speech; speech that runs into the stop reaches the engine in the tail; two dictations in a
// row give the same segments. The speech found is read from the `transcription_finished` log event.
import { cachedModelFile, loadSherpa, readWav16k, VAD_ID } from '@fluister/engines/vad/engine-files.test-util';
import { SherpaVad, type SherpaVadModule } from '@fluister/engines/vad/sherpa-vad';
import { describe, expect, it } from 'vitest';
import { ENVIRONMENT_SKIPPED, requireClip } from '../../../../test-support/fixtures';
import { FakeClock } from '../contracts/fakes/clock';
import { FakeLogger } from '../contracts/fakes/logger';
import { createTranscriber, type TranscriberDeps } from './pipeline';
import { ToneEngine } from './tone.test-util';

const FRAME = 1600; // 100 ms
const tick = () => new Promise((r) => setImmediate(r));

function vadModel(ctx: { skip(note?: string): void }): string {
  const model = cachedModelFile(VAD_ID, 'silero_vad.onnx');
  if (model === null) {
    const note = `${ENVIRONMENT_SKIPPED}: silero_vad.onnx not in the dev cache (npm run fetch:models)`;
    console.warn(note);
    ctx.skip(note);
    throw new Error(note);
  }
  return model;
}

function peak(a: Int16Array): number {
  let p = 0;
  for (const x of a) p = Math.max(p, Math.abs(x));
  return p;
}

/** The clip scaled so its peak is `dbfs`. */
function toPeak(a: Int16Array, dbfs: number): Int16Array {
  const f = (32767 * 10 ** (dbfs / 20)) / peak(a);
  return a.map((x) => Math.max(-32768, Math.min(32767, Math.round(x * f))));
}

function concat(...parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Deterministic white Gaussian noise at an RMS level (dBFS). */
function noise(ms: number, rmsDbfs: number): Int16Array {
  let seed = 0x5eed;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed + 1) / 0x80000001;
  };
  const sigma = 32768 * 10 ** (rmsDbfs / 20);
  const out = new Int16Array(ms * 16);
  for (let i = 0; i < out.length; i++) {
    const g = Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand());
    out[i] = Math.round(g * sigma);
  }
  return out;
}

function pipeline(model: string) {
  const engine = new ToneEngine();
  const logger = new FakeLogger();
  const deps: TranscriberDeps = {
    engine,
    vad: new SherpaVad({ sherpa: loadSherpa<SherpaVadModule>(), model }),
    clock: new FakeClock(),
    logger,
    model: () => ({ id: 'test-model', rtf: 0.1 }),
    autoFallback: () => 'en',
  };
  const t = createTranscriber(deps);
  let n = 0;
  const dictate = async (samples: Int16Array) => {
    const id = `d${++n}`;
    t.begin(id, { language: 'en', quality: 'fast', live: true });
    await tick();
    const from = engine.calls.length;
    for (let i = 0; i < samples.length; i += FRAME) {
      t.push(samples.slice(i, i + FRAME));
      await tick();
    }
    await t.finish(new AbortController().signal);
    const fin = logger.events('transcription_finished').find((e) => e.fields['dictationId'] === id)!.fields;
    return {
      speechMs: fin['speechMs'] as number,
      vadGainDb: fin['vadGainDb'] as number,
      rmsDbfs: fin['rmsDbfs'] as number | null,
      segments: engine.calls.slice(from).map((c) => c.samples),
    };
  };
  return { dictate };
}

describe('the VAD hears quiet speech (real Silero, through the pipeline)', () => {
  it('the S1d quiet set keeps at least 90 % of the speech of the −3 dBFS original', async (ctx) => {
    const model = vadModel(ctx);
    const jfk = readWav16k(requireClip(ctx, 'jfk'));
    const { dictate } = pipeline(model);
    const reference = (await dictate(toPeak(jfk, -3))).speechMs;
    expect(reference).toBeGreaterThan(7000);
    for (const level of [-30, -40, -45]) {
      const r = await dictate(toPeak(jfk, level));
      console.info(`jfk at ${level} dBFS peak: ${r.speechMs} of ${reference} ms, vadGainDb ${r.vadGainDb}`);
      expect(r.speechMs, `${level} dBFS peak`).toBeGreaterThanOrEqual(0.9 * reference);
    }
  });

  it('a −1 dBFS click 100 ms before quiet speech does not stop that speech being found', async (ctx) => {
    const model = vadModel(ctx);
    const quiet = toPeak(readWav16k(requireClip(ctx, 'jfk')), -40);
    const { dictate } = pipeline(model);
    const lead = new Int16Array(16 * 500);
    const without = await dictate(concat(lead, new Int16Array(16 * 105), quiet));
    // A 5 ms key click at a −1 dBFS peak, then 100 ms of silence, then the quiet speech.
    const click = new Int16Array(16 * 5).map((_, i) => (i % 2 === 0 ? 29204 : -29204));
    const withClick = await dictate(concat(lead, click, new Int16Array(16 * 100), quiet));
    console.info(`click: ${withClick.speechMs} ms with, ${without.speechMs} ms without`);
    expect(without.speechMs).toBeGreaterThan(6000);
    expect(withClick.speechMs).toBeGreaterThanOrEqual(0.9 * without.speechMs);
  });

  it('noise at −60 dBFS RMS gives less than 250 ms of speech', async (ctx) => {
    const model = vadModel(ctx);
    const { dictate } = pipeline(model);
    const r = await dictate(noise(10_000, -60));
    console.info(`noise at −60 dBFS RMS: ${r.speechMs} ms of speech, vadGainDb ${r.vadGainDb}, rms ${r.rmsDbfs}`);
    expect(r.rmsDbfs).toBeCloseTo(-60, 0);
    expect(r.speechMs).toBeLessThan(250);
    expect(r.segments).toEqual([]);
  });

  it('speech that runs into the stop ends up in the tail segment, with the original samples', async (ctx) => {
    const model = vadModel(ctx);
    const jfk = toPeak(readWav16k(requireClip(ctx, 'jfk')), -35);
    // jfk.wav, then the opening again, stopped mid-word (2.0 s into the clip).
    const input = concat(jfk, jfk.subarray(0, 16 * 2000));
    const { dictate } = pipeline(model);
    const r = await dictate(input);
    const tail = r.segments[r.segments.length - 1]!;
    expect(r.segments.length).toBeGreaterThanOrEqual(2);
    expect(tail.length).toBeGreaterThan(16 * 1500);
    expect(tail).toEqual(input.subarray(input.length - tail.length));
  });

  it('two dictations in a row on one pipeline give the same segments', async (ctx) => {
    const model = vadModel(ctx);
    const jfk = toPeak(readWav16k(requireClip(ctx, 'jfk')), -35);
    const input = concat(jfk, new Int16Array(16 * 700), jfk);
    const { dictate } = pipeline(model);
    const first = await dictate(input);
    const second = await dictate(input);
    expect(first.segments.length).toBeGreaterThanOrEqual(2);
    expect(second.speechMs).toBe(first.speechMs);
    expect(second.segments).toEqual(first.segments);
  });
});
