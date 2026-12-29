// S32 (D34): no length cap. The pipeline keeps memory flat however long the dictation (only the open segment and the
// queue are held, and a segment's audio goes once its transcript is final), reports when speech was last heard (for
// the machine's silence stop), and delivers the earlier segments' text when a later one fails (cut short).
import { FakeVad } from '@fluister/engines/fake/vad';
import { describe, expect, it } from 'vitest';
import type { EngineError, Pcm, TranscribeOptions, Transcript } from '../contracts/engine';
import { FakeClock } from '../contracts/fakes/clock';
import { FakeLogger } from '../contracts/fakes/logger';
import type { Vad } from '../contracts/ports';
import type { Result } from '../contracts/types';
import { PIPELINE } from '../settings/defaults';
import { createTranscriber } from './pipeline';
import { audio, ToneEngine, word, words, SPM, type Piece } from './tone.test-util';

const tick = () => new Promise((r) => setImmediate(r));
const FRAME = 1600; // 100 ms
const MAX_SEGMENT = PIPELINE.maxSegmentMs * SPM;

function setup(o: { engine?: ToneEngine; vad?: Vad | null; live?: boolean } = {}) {
  const engine = o.engine ?? new ToneEngine();
  const clock = new FakeClock(5_000_000);
  const logger = new FakeLogger();
  const t = createTranscriber({
    engine,
    vad: o.vad === undefined ? new FakeVad() : o.vad,
    clock,
    logger,
    model: () => ({ id: 'test-model', rtf: 0.1 }),
    autoFallback: () => 'nl',
  });
  const begin = async () => {
    t.begin('d1', { language: 'en', quality: 'fast', live: o.live ?? true });
    await tick();
  };
  /** Pushes the audio in 100 ms frames; the clock moves with it, as it would in real time. */
  const record = async (samples: Int16Array, each?: () => void) => {
    for (let i = 0; i < samples.length; i += FRAME) {
      const frame = samples.slice(i, i + FRAME);
      clock.advance(frame.length / SPM);
      t.push(frame);
      await tick();
      each?.();
    }
  };
  return { t, engine, clock, logger, begin, record };
}

/** An engine whose calls wait until the test lets them go, one by one. */
class GateEngine extends ToneEngine {
  private gates: (() => void)[] = [];
  /** The length of each call's audio, recorded as it arrives (before it waits). */
  readonly lengths: number[] = [];
  get waiting(): number {
    return this.gates.length;
  }
  letOneGo(): void {
    this.gates.shift()?.();
  }
  override async transcribe(
    pcm: Pcm,
    options: TranscribeOptions,
    signal: AbortSignal,
  ): Promise<Result<Transcript, EngineError>> {
    this.lengths.push(pcm.samples.length);
    await new Promise<void>((resolve) => this.gates.push(resolve));
    return super.transcribe(pcm, options, signal);
  }
}

// One cycle: 16 words (about 6.3 s of speech, over the 6 s minimum of D39), then a 1.3 s pause, so every cycle is cut live into one segment.
const CYCLE_WORDS = Array.from({ length: 16 }, (_, i) => (2 + (i % 9)) * 1000);
const CYCLE: Piece[] = [...words(CYCLE_WORDS), [1300, 0]];
const CYCLE_TEXT = CYCLE_WORDS.map(word).join(' ');

describe('memory stays flat (D34)', () => {
  it('60 minutes of speech with pauses, live on: never more than the open segment plus the queue', async () => {
    const s = setup();
    await s.begin();
    const cycle = audio(CYCLE);
    const cycles = Math.ceil((60 * 60_000 * SPM) / cycle.length);
    let maxOpen = 0;
    let maxHeld = 0;
    let pushed = 0;
    for (let c = 0; c < cycles; c++) {
      await s.record(cycle, () => {
        const held = s.t.heldAudio();
        maxOpen = Math.max(maxOpen, held.open);
        maxHeld = Math.max(maxHeld, held.open + held.queued);
        // The engine keeps up: at most the segment it is working on waits in the queue.
        expect(held.queued).toBeLessThanOrEqual(MAX_SEGMENT);
        expect(held.open).toBeLessThanOrEqual(MAX_SEGMENT + FRAME);
      });
      pushed += cycle.length;
    }
    expect(pushed / SPM).toBeGreaterThanOrEqual(60 * 60_000);
    // Flat: about one cycle (from the last cut to 500 ms into the next pause), against an hour recorded.
    const bound = cycle.length + 1000 * SPM;
    expect(maxOpen).toBeLessThanOrEqual(bound);
    expect(maxHeld).toBeLessThanOrEqual(2 * bound);
    const result = await s.t.finish(new AbortController().signal);
    expect(result).toEqual({
      ok: true,
      value: { text: Array.from({ length: cycles }, () => CYCLE_TEXT).join(' '), language: 'en', cutShort: null },
    });
    expect(s.engine.calls.length).toBe(cycles);
    expect(s.t.heldAudio()).toEqual({ open: 0, queued: 0 });
  }, 120_000);

  it("a segment's audio is held while it waits and runs, and released once its transcript is final", async () => {
    const engine = new GateEngine();
    const s = setup({ engine });
    await s.begin();
    const one = audio(CYCLE);
    await s.record(one);
    await s.record(one);
    // Two segments cut; the first is with the engine, the second waits.
    expect(engine.waiting).toBe(1);
    const seg = (i: number) => engine.lengths[i] ?? 0;
    const held = s.t.heldAudio();
    expect(held.queued).toBeGreaterThan(seg(0)); // both segments' audio
    engine.letOneGo();
    await tick();
    await tick();
    expect(s.logger.events('segment_transcribed')).toHaveLength(1);
    // The first is final: only the second (now running) is still held.
    expect(s.t.heldAudio().queued).toBe(seg(1));
    engine.letOneGo();
    await tick();
    await tick();
    expect(s.t.heldAudio().queued).toBe(0);
    const pending = s.t.finish(new AbortController().signal);
    await tick();
    while (engine.waiting > 0) {
      engine.letOneGo();
      await tick();
    }
    expect((await pending).ok).toBe(true);
  });

  it('without silence filtering, only the 28 s rule cuts and the buffer still lets go of what it cut', async () => {
    const s = setup({ vad: null });
    await s.begin();
    // 90 s of steady tone: three 28 s cuts.
    await s.record(audio([[90_000, 3000]]), () => {
      expect(s.t.heldAudio().open).toBeLessThanOrEqual(MAX_SEGMENT + FRAME);
    });
    // With live off (no VAD), the cut segments wait for release: that is the setting's cost (§4.4.2 step 1).
    const { open, queued } = s.t.heldAudio();
    expect(open + queued).toBe(90_000 * SPM);
    expect(queued).toBeGreaterThan(2 * MAX_SEGMENT);
    const result = await s.t.finish(new AbortController().signal);
    expect(result.ok).toBe(true);
    const sent = s.engine.calls.map((c) => c.samples.length);
    expect(sent).toHaveLength(4);
    expect(sent.reduce((a, b) => a + b, 0)).toBe(90_000 * SPM);
    for (const n of sent) expect(n).toBeLessThanOrEqual(MAX_SEGMENT);
  });
});

describe('pre-checks are unchanged when most of the recording has been released', () => {
  it('a short word before a long silence still passes, and the word still reaches the engine', async () => {
    const s = setup();
    await s.begin();
    await s.record(
      audio([
        [300, 3000],
        [60_000, 0],
      ]),
    );
    expect(s.t.heldAudio().open).toBeLessThanOrEqual(MAX_SEGMENT + FRAME);
    expect(await s.t.finish(new AbortController().signal)).toEqual({
      ok: true,
      value: { text: 'w3', language: 'en', cutShort: null },
    });
  });

  it('too little speech before a long silence is still no_speech: speech is a running total', async () => {
    const s = setup();
    await s.begin();
    await s.record(
      audio([
        [200, 3000],
        [60_000, 0],
      ]),
    );
    expect(await s.t.finish(new AbortController().signal)).toEqual({ ok: false, error: 'no_speech' });
    expect(s.engine.calls).toHaveLength(0);
  });
});

describe('lastSpeechAt (§4.1 silence stop)', () => {
  it('with the VAD: null before speech, the time of the last speech after it, unchanged by silence', async () => {
    const s = setup();
    await s.begin();
    const t0 = s.clock.now();
    await s.record(audio([[1000, 0]]));
    expect(s.t.lastSpeechAt()).toBeNull();
    await s.record(audio([[2000, 3000]]));
    // Still speaking: the last frame.
    expect(s.t.lastSpeechAt()).toBe(s.clock.now());
    await s.record(audio([[30_000, 0]]));
    // The speech ended 3 s in; the VAD reports it after its own minimum silence, at its own time.
    expect(s.t.lastSpeechAt()).toBeGreaterThanOrEqual(t0 + 2900);
    expect(s.t.lastSpeechAt()).toBeLessThanOrEqual(t0 + 3000);
    await s.record(audio([[500, 3000]]));
    expect(s.t.lastSpeechAt()).toBe(s.clock.now());
    s.t.abort();
    expect(s.t.lastSpeechAt()).toBeNull();
  });

  it('without silence filtering: a frame peaking at −50 dBFS or above is speech, a quieter one is not', async () => {
    const s = setup({ vad: null });
    await s.begin();
    await s.record(audio([[1000, 103]])); // −50.04 dBFS
    expect(s.t.lastSpeechAt()).toBeNull();
    await s.record(audio([[100, 104]])); // −49.96 dBFS
    const heard = s.clock.now();
    expect(s.t.lastSpeechAt()).toBe(heard);
    await s.record(audio([[5000, 50]]));
    expect(s.t.lastSpeechAt()).toBe(heard);
  });

  it('when the VAD fails to start, the level rule takes over', async () => {
    const vad: Vad = { createStream: () => Promise.reject(new Error('no model')) };
    const s = setup({ vad });
    await s.begin();
    await s.record(audio([[500, 3000]]));
    expect(s.t.lastSpeechAt()).toBe(s.clock.now());
  });

  it('a new dictation starts with nothing heard', async () => {
    const s = setup();
    await s.begin();
    await s.record(audio([[1000, 3000]]));
    expect(s.t.lastSpeechAt()).not.toBeNull();
    await s.begin();
    expect(s.t.lastSpeechAt()).toBeNull();
  });
});

describe('cut short (§4.1)', () => {
  // Five segments, each cut at its pause; the fifth is the tail.
  const FIVE: Piece[] = [CYCLE, CYCLE, CYCLE, CYCLE, CYCLE].flat();

  it.each([
    ['timeout', true],
    ['no_progress', true],
    ['crashed', true],
    ['timeout', false],
  ] as const)(
    'segment 3 of 5 fails with %s (live %s): the text of segments 1–2 with cutShort, nothing after it is sent',
    async (error, live) => {
      const engine = new ToneEngine();
      engine.failAt.set(2, error);
      const s = setup({ engine, live });
      await s.begin();
      await s.record(audio(FIVE));
      const result = await s.t.finish(new AbortController().signal);
      expect(result).toEqual({
        ok: true,
        value: { text: `${CYCLE_TEXT} ${CYCLE_TEXT}`, language: 'en', cutShort: error },
      });
      expect(engine.calls).toHaveLength(3);
      expect(s.t.heldAudio()).toEqual({ open: 0, queued: 0 });
      // Segments cut after the failure (live) never keep their audio.
      expect(s.logger.events('segment_transcribed')).toHaveLength(2);
    },
  );

  it('the first segment failing is an engine error, not a cut short', async () => {
    const engine = new ToneEngine();
    engine.failAt.set(0, 'timeout');
    const s = setup({ engine });
    await s.begin();
    await s.record(audio(FIVE));
    expect(await s.t.finish(new AbortController().signal)).toEqual({ ok: false, error: 'timeout' });
  });

  it.each(['engine_missing', 'model_invalid', 'path_unsupported'] as const)(
    'a later segment failing with %s is an engine error (the engine is broken, not the segment)',
    async (error) => {
      const engine = new ToneEngine();
      engine.failAt.set(2, error);
      const s = setup({ engine });
      await s.begin();
      await s.record(audio(FIVE));
      expect(await s.t.finish(new AbortController().signal)).toEqual({ ok: false, error });
    },
  );

  it('segments 1–2 that the filter empties: the failure is reported, not no_speech', async () => {
    const engine = new ToneEngine();
    engine.failAt.set(2, 'crashed');
    const clock = new FakeClock(0);
    const t = createTranscriber({
      engine,
      vad: new FakeVad(),
      clock,
      logger: new FakeLogger(),
      model: () => ({ id: 'm', rtf: 0.1 }),
      autoFallback: () => 'en',
      filter: () => ({ text: '', segmentsDropped: 2 }),
    });
    t.begin('d1', { language: 'en', quality: 'fast', live: true });
    await tick();
    const all = audio(FIVE);
    for (let i = 0; i < all.length; i += FRAME) {
      t.push(all.slice(i, i + FRAME));
      await tick();
    }
    expect(await t.finish(new AbortController().signal)).toEqual({ ok: false, error: 'crashed' });
  });
});
