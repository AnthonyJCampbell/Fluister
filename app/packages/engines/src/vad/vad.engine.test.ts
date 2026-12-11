// SLICES S24 (test:engine): the real Silero VAD through sherpa-onnx-node, streamed in the recorder's 100 ms frames.
// On the 70 s clip its speech regions, and the live cuts core's segmenter makes from its events, match S1d's offline
// run (spikes/s1d/results/fixtures.json, en-70s-pauses) within 100 ms.
import { PIPELINE } from '@fluister/core/settings/defaults';
import { Segmenter } from '@fluister/core/transcribe/segmenter';
import type { VadEvent } from '@fluister/core/contracts/index';
import { describe, expect, it } from 'vitest';
import { ENVIRONMENT_SKIPPED, requireClip } from '../../../../test-support/fixtures';
import { cachedModelFile, loadSherpa, readWav16k, VAD_ID } from './engine-files.test-util';
import { SherpaVad, type SherpaVadModule } from './sherpa-vad';

const FRAME = 1600; // 100 ms

/** S1d, results/fixtures.json → en-70s-pauses (pinned silero_vad.onnx, same settings). */
const S1D_REGIONS = [
  [678, 5016],
  [5254, 9176],
  [9734, 13528],
  [14150, 16952],
  [21222, 28312],
  [32774, 38744],
  [42630, 45144],
];
const S1D_CUTS = [9376, 13728, 28512, 38944];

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

async function stream(model: string, audio: Int16Array) {
  const vad = new SherpaVad({ sherpa: loadSherpa<SherpaVadModule>(), model });
  const s = await vad.createStream();
  const segmenter = new Segmenter(PIPELINE, true, (_from, to) => to);
  const events: VadEvent[] = [];
  const cuts: number[] = [];
  for (let at = 0; at < audio.length; at += FRAME) {
    const end = Math.min(audio.length, at + FRAME);
    const ev = s.push(audio.subarray(at, end));
    events.push(...ev);
    cuts.push(...segmenter.advance(ev, end));
  }
  const last = s.flush();
  events.push(...last);
  cuts.push(...segmenter.advance(last, audio.length));
  s.dispose();
  const regions: number[][] = [];
  for (let i = 0; i + 1 < events.length; i += 2) regions.push([events[i]!.atMs, events[i + 1]!.atMs]);
  return { events, regions, cutsMs: cuts.map((c) => Math.round(c / 16)) };
}

const within = (actual: number[], expected: number[], ms: number) =>
  actual.length === expected.length && actual.every((a, i) => Math.abs(a - expected[i]!) <= ms);

describe('Silero VAD (sherpa-onnx), streamed', () => {
  it('finds the speech regions of the 70 s clip as S1d did, within 100 ms', async (ctx) => {
    const model = vadModel(ctx);
    const audio = readWav16k(requireClip(ctx, 'en-70s-pauses'));
    const { events, regions } = await stream(model, audio);
    expect(events.map((e) => e.kind)).toEqual(S1D_REGIONS.flatMap(() => ['speechStart', 'speechEnd']));
    expect(regions.length).toBe(S1D_REGIONS.length);
    regions.forEach((r, i) => {
      expect(Math.abs(r[0]! - S1D_REGIONS[i]![0]!), `start of region ${i}`).toBeLessThanOrEqual(100);
      expect(Math.abs(r[1]! - S1D_REGIONS[i]![1]!), `end of region ${i}`).toBeLessThanOrEqual(100);
    });
  });

  it('gives the same live cuts on the 70 s clip as S1d, within 100 ms', async (ctx) => {
    const model = vadModel(ctx);
    const audio = readWav16k(requireClip(ctx, 'en-70s-pauses'));
    const { cutsMs } = await stream(model, audio);
    expect(within(cutsMs, S1D_CUTS, 100), `cuts ${JSON.stringify(cutsMs)} vs S1d ${JSON.stringify(S1D_CUTS)}`).toBe(
      true,
    );
  });

  it('finds speech in jfk.wav and none in digital silence', async (ctx) => {
    const model = vadModel(ctx);
    const speech = await stream(model, readWav16k(requireClip(ctx, 'jfk')));
    expect(speech.regions.length).toBeGreaterThanOrEqual(3);
    const silence = await stream(model, new Int16Array(16000 * 3));
    expect(silence.events).toEqual([]);
  });

  it('finds no speech in the recorded room silence', async (ctx) => {
    const model = vadModel(ctx);
    const { events } = await stream(model, readWav16k(requireClip(ctx, 'silence-10s')));
    expect(events).toEqual([]);
  });
});
