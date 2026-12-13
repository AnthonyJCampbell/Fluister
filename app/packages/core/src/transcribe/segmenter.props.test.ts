// S30 properties (fast-check): live segmentation never loses or duplicates a sample, and no segment exceeds 28 s.
import { FakeVad } from '@fluister/engines/fake/vad';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../contracts/fakes/clock';
import { FakeLogger } from '../contracts/fakes/logger';
import type { VadEvent } from '../contracts/ports';
import { PIPELINE } from '../settings/defaults';
import { msToSamples } from './audio';
import { createTranscriber } from './pipeline';
import { Segmenter } from './segmenter';
import { ToneEngine } from './tone.test-util';

const MAX = msToSamples(PIPELINE.maxSegmentMs);

/** Alternating speech and silence stretches (ms), starting with either. */
const timeline = fc.record({
  speechFirst: fc.boolean(),
  stretches: fc.array(fc.tuple(fc.integer({ min: 10, max: 12_000 }), fc.integer({ min: 10, max: 4000 })), {
    minLength: 0,
    maxLength: 12,
  }),
  tailMs: fc.integer({ min: 0, max: 3000 }),
});

/** Shorter recordings for the end-to-end property (each sample goes through the fake VAD), still past 28 s. */
const shortTimeline = fc.record({
  speechFirst: fc.boolean(),
  stretches: fc.array(fc.tuple(fc.integer({ min: 10, max: 9000 }), fc.integer({ min: 10, max: 2500 })), {
    minLength: 0,
    maxLength: 6,
  }),
  tailMs: fc.integer({ min: 0, max: 1500 }),
});

type Timeline = { speechFirst: boolean; stretches: [number, number][]; tailMs: number };

function events(t: Timeline): { events: VadEvent[]; totalMs: number } {
  const out: VadEvent[] = [];
  let at = t.speechFirst ? 0 : 200;
  for (const [speech, silence] of t.stretches) {
    out.push({ kind: 'speechStart', atMs: at });
    at += speech;
    out.push({ kind: 'speechEnd', atMs: at });
    at += silence;
  }
  return { events: out, totalMs: at + t.tailMs };
}

/**
 * Speech as the fake VAD reports it (10 ms windows, a window is speech when its peak reaches 1000; gaps shorter than
 * its 300 ms minimum silence stay inside the region). Exact, so 241 ms of speech counts as the 250 ms it is reported as.
 */
function vadSpeechMs(samples: Int16Array): number {
  const win = msToSamples(10);
  const regions: [number, number][] = [];
  for (let w = 0; w * win < samples.length; w++) {
    let peak = 0;
    for (let i = w * win; i < Math.min(samples.length, (w + 1) * win); i++)
      peak = Math.max(peak, Math.abs(samples[i]!));
    if (peak < 1000) continue;
    const last = regions[regions.length - 1];
    if (last !== undefined && w * 10 - last[1] < 300) last[1] = (w + 1) * 10;
    else regions.push([w * 10, (w + 1) * 10]);
  }
  return regions.reduce((n, [from, to]) => n + to - from, 0);
}

describe('Segmenter properties', () => {
  it('segments tile the recording: none empty, none over 28 s, whatever the batching and the quiet spot', () => {
    fc.assert(
      fc.property(
        timeline,
        fc.integer({ min: 1, max: 5 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (t, batch, q) => {
          const { events: evs, totalMs } = events(t);
          const total = msToSamples(totalMs);
          const seg = new Segmenter(PIPELINE, (from, to) => from + Math.floor(q * (to - from)));
          for (let i = 0; i < evs.length; i += batch) {
            const chunk = evs.slice(i, i + batch);
            seg.advance(chunk, msToSamples(chunk[chunk.length - 1]!.atMs));
          }
          seg.advance([], total);
          if (total === 0) {
            expect(seg.cuts).toEqual([]); // nothing recorded: no segment at all
            return;
          }
          const bounds = [0, ...seg.cuts, total];
          let covered = 0;
          for (let i = 1; i < bounds.length; i++) {
            const len = bounds[i]! - bounds[i - 1]!;
            expect(len).toBeGreaterThan(0);
            expect(len).toBeLessThanOrEqual(MAX);
            covered += len;
          }
          expect(covered).toBe(total);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('Transcriber properties', () => {
  it('pinned: 241 ms of speech is 250 ms to the 10 ms VAD, so it passes the pre-check and is transcribed', async () => {
    const samples = new Int16Array(msToSamples(200 + 241 + 10));
    samples.fill(1500, msToSamples(200), msToSamples(441));
    expect(vadSpeechMs(samples)).toBe(250);
    const engine = new ToneEngine();
    const tr = createTranscriber({
      engine,
      vad: new FakeVad(),
      clock: new FakeClock(),
      logger: new FakeLogger(),
      model: () => ({ id: 'm', rtf: 0.1 }),
      autoFallback: () => 'en',
    });
    tr.begin('p', { language: 'en', quality: 'fast', live: true });
    await Promise.resolve();
    tr.push(samples);
    expect((await tr.finish(new AbortController().signal)).ok).toBe(true);
    expect(engine.calls.length).toBe(1);
  });

  it('every sample of speech reaches the engine exactly once, in order; no engine input exceeds 28 s', async () => {
    await fc.assert(
      fc.asyncProperty(shortTimeline, fc.integer({ min: 1, max: 10 }), async (t, frameTenths) => {
        // Speech samples carry a running counter (|value| ≥ 1000, heard by the VAD); silence is 0.
        const { totalMs } = events(t);
        const samples = new Int16Array(msToSamples(totalMs));
        let at = msToSamples(t.speechFirst ? 0 : 200);
        let n = 0;
        for (const [speech, silence] of t.stretches) {
          for (let i = 0; i < msToSamples(speech); i++, n++)
            samples[at + i] = (n % 2 === 0 ? 1 : -1) * (1000 + (n % 20_000));
          at += msToSamples(speech + silence);
        }
        const engine = new ToneEngine();
        const tr = createTranscriber({
          engine,
          vad: new FakeVad(),
          clock: new FakeClock(),
          logger: new FakeLogger(),
          model: () => ({ id: 'm', rtf: 0.1 }),
          autoFallback: () => 'en',
        });
        tr.begin('p', { language: 'en', quality: 'fast', live: true });
        await Promise.resolve();
        const frame = msToSamples(frameTenths * 100);
        for (let i = 0; i < samples.length; i += frame) {
          tr.push(samples.slice(i, i + frame));
          await new Promise((r) => setImmediate(r));
        }
        const result = await tr.finish(new AbortController().signal);
        const speechIn = samples.filter((x) => x !== 0);
        if (vadSpeechMs(samples) < PIPELINE.minSpeechMs) {
          expect(result).toEqual({ ok: false, error: 'no_speech' });
          return;
        }
        const sent: number[] = [];
        for (const c of engine.calls) {
          expect(c.samples.length).toBeLessThanOrEqual(MAX);
          for (const x of c.samples) if (x !== 0) sent.push(x);
        }
        expect(sent.length).toBe(speechIn.length);
        // A plain loop: deep-equal on a million samples is slow enough to starve other test files.
        const firstDiff = sent.findIndex((x, i) => x !== speechIn[i]);
        expect(firstDiff).toBe(-1);
      }),
      { numRuns: 20 },
    );
  }, 60_000);
});

describe('Transcriber properties, VAD off (D22)', () => {
  it('every sample reaches the engine exactly once, in order; no engine input exceeds 28 s', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 75_000 }),
        fc.integer({ min: 1, max: 10 }),
        fc.boolean(),
        async (ms, frameTenths, live) => {
          const samples = new Int16Array(msToSamples(ms));
          for (let i = 0; i < samples.length; i++) samples[i] = (i % 2 === 0 ? 1 : -1) * (1000 + (i % 20_000));
          const engine = new ToneEngine();
          const tr = createTranscriber({
            engine,
            vad: null,
            clock: new FakeClock(),
            logger: new FakeLogger(),
            model: () => ({ id: 'm', rtf: 0.1 }),
            autoFallback: () => 'en',
          });
          tr.begin('p', { language: 'en', quality: 'fast', live });
          const frame = msToSamples(frameTenths * 1000);
          for (let i = 0; i < samples.length; i += frame) {
            tr.push(samples.slice(i, i + frame));
            await new Promise((r) => setImmediate(r));
          }
          const result = await tr.finish(new AbortController().signal);
          if (ms < PIPELINE.minSpeechMs) {
            expect(result).toEqual({ ok: false, error: 'no_speech' });
            return;
          }
          let at = 0;
          let wrong = 0;
          for (const c of engine.calls) {
            expect(c.samples.length).toBeLessThanOrEqual(MAX);
            for (const x of c.samples) if (x !== samples[at++]) wrong++;
          }
          expect(at).toBe(samples.length);
          expect(wrong).toBe(0);
        },
      ),
      { numRuns: 10 },
    );
  }, 60_000);
});
