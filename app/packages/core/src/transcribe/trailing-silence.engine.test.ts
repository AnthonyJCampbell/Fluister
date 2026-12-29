// #113 (SPEC §4.4.2 step 3): speech, then a pause that goes on until the key is released. With the real Silero VAD
// and real room tone (the recorded `silence-10s` clip, looped) after about 4 s of speech (jfk), the sentence is
// queued 500 ms into the pause, before release, and the room tone is never sent to the engine.
import { cachedModelFile, loadSherpa, readWav16k, VAD_ID } from '@fluister/engines/vad/engine-files.test-util';
import { SherpaVad, type SherpaVadModule } from '@fluister/engines/vad/sherpa-vad';
import { describe, expect, it } from 'vitest';
import { ENVIRONMENT_SKIPPED, requireClip } from '../../../../test-support/fixtures';
import { FakeClock } from '../contracts/fakes/clock';
import { FakeLogger } from '../contracts/fakes/logger';
import { createTranscriber } from './pipeline';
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

/** `ms` of the clip, looped when it is shorter. */
function looped(clip: Int16Array, ms: number): Int16Array {
  const out = new Int16Array(ms * 16);
  for (let i = 0; i < out.length; i++) out[i] = clip[i % clip.length]!;
  return out;
}

describe('speech followed by room tone until release (real Silero, through the pipeline)', () => {
  it('queues the sentence before release and sends no room tone', async (ctx) => {
    const model = vadModel(ctx);
    const speech = readWav16k(requireClip(ctx, 'jfk')).slice(0, 4000 * 16);
    const room = looped(readWav16k(requireClip(ctx, 'silence-10s')), 12_000);
    const engine = new ToneEngine();
    const t = createTranscriber({
      engine,
      vad: new SherpaVad({ sherpa: loadSherpa<SherpaVadModule>(), model }),
      clock: new FakeClock(),
      logger: new FakeLogger(),
      model: () => ({ id: 'test-model', rtf: 0.1 }),
      autoFallback: () => 'en',
      params: { liveMinSpeechMs: 3000 }, // the clip has 4 s of speech; the default is 6 s since D39
    });
    t.begin('d1', { language: 'en', quality: 'fast', live: true });
    await tick();
    const all = new Int16Array(speech.length + room.length);
    all.set(speech);
    all.set(room, speech.length);
    for (let i = 0; i < all.length; i += FRAME) {
      t.push(all.slice(i, i + FRAME));
      await tick();
    }
    const before = engine.calls.length;
    await t.finish(new AbortController().signal);
    // The recorded room tone has two clicks the VAD takes for speech (about 1.5 s and 0.6 s); everything else in the
    // 12 s of tone is silence and must not be sent. The sentence was queued before release; the tail ends 500 ms after the
    // last click.
    expect(before).toBe(1);
    const sent = engine.calls.map((c) => c.samples.length / 16);
    // The first segment is 4 s of jfk and the first click; the tail is the last click with 500 ms of room tone on each
    // side (measured 1562 ms; before D39 it also held the 6 s of room tone in front of the click). Bounds: the speech
    // and the click are not cut short, and hardly any of the 12 s of room tone is sent.
    expect(sent[0]!).toBeGreaterThanOrEqual(3800);
    expect(sent[sent.length - 1]!).toBeGreaterThanOrEqual(1500);
    expect(sent.reduce((n, x) => n + x, 0)).toBeLessThanOrEqual(8500);
  });
});
