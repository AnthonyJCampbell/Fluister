// S30: the Transcriber (SPEC §4.4.2) with a fake engine, a fake VAD and a fake clock: pre-checks, the auto-language
// rerun, timeouts, abort, join/filter/formatter, and live segmentation on/off giving the same text for the same audio.
import { FakeVad } from '@fluister/engines/fake/vad';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../contracts/fakes/clock';
import { FakeLogger } from '../contracts/fakes/logger';
import type { Vad, VadEvent, VadStream } from '../contracts/ports';
import type { Language } from '../contracts/types';
import { createTranscriber, defaultFilter, type TranscriberDeps } from './pipeline';
import { audio, hear, ToneEngine, word, words, SPM, type Piece } from './tone.test-util';

const tick = () => new Promise((r) => setImmediate(r));
const FRAME = 1600; // 100 ms

interface Opts {
  live?: boolean;
  language?: Language;
  engine?: ToneEngine;
  vad?: Vad | null;
  rtf?: number | null;
  deps?: Partial<TranscriberDeps>;
}

function setup(o: Opts = {}) {
  const engine = o.engine ?? new ToneEngine();
  const clock = new FakeClock();
  const logger = new FakeLogger();
  const forecasts: number[] = [];
  const t = createTranscriber({
    engine,
    vad: o.vad === undefined ? new FakeVad() : o.vad,
    clock,
    logger,
    model: () => ({ id: 'test-model', rtf: o.rtf === undefined ? 0.1 : o.rtf }),
    autoFallback: () => 'nl',
    onLongForecast: (m) => forecasts.push(m),
    params: { liveMinSpeechMs: 3000 }, // the recordings here are written for 3 s; the default is 6 s since D39
    ...o.deps,
  });
  const begin = () => t.begin('d1', { language: o.language ?? 'en', quality: 'fast', live: o.live ?? true });
  /** Pushes the audio in 100 ms frames, letting the queue run between frames. */
  const record = async (samples: Int16Array) => {
    for (let i = 0; i < samples.length; i += FRAME) {
      t.push(samples.slice(i, i + FRAME));
      await tick();
    }
  };
  const progress: number[] = [];
  const finish = (signal = new AbortController().signal) => t.finish(signal, (f) => progress.push(f));
  return { t, engine, clock, logger, forecasts, begin, record, finish, progress };
}

async function dictate(pieces: Piece[], o: Opts = {}) {
  const s = setup(o);
  s.begin();
  await tick();
  await s.record(audio(pieces));
  const callsBeforeFinish = s.engine.calls.length;
  const result = await s.finish();
  return { ...s, result, callsBeforeFinish };
}

// About 41 s with three long pauses and one stretch over 28 s: live cuts at the pauses and at the cap.
const amps = (n: number, from: number) => Array.from({ length: n }, (_, i) => (from + (i % 9)) * 1000);
const LONG: Piece[] = [
  [700, 0],
  ...words(amps(10, 2)),
  [1500, 0],
  ...words(amps(12, 3)),
  [900, 0],
  ...words(amps(4, 5)),
  [3000, 0],
  ...words(amps(6, 2)),
  [200, 0],
];
const LONG_TEXT = [...amps(10, 2), ...amps(12, 3), ...amps(4, 5), ...amps(6, 2)].map(word).join(' ');

/** Room tone: low-level deterministic noise (not digital zeros), `amp` peak. */
function roomTone(ms: number, amp: number): Int16Array {
  const out = new Int16Array(ms * SPM);
  let x = 12345;
  for (let i = 0; i < out.length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out[i] = Math.round(((x % 2001) - 1000) * (amp / 1000));
  }
  return out;
}

describe('Transcriber: continuing silence after speech', () => {
  it('cuts live 500 ms into a pause that never ends, and does not send the room tone', async () => {
    for (const amp of [10, 20, 30]) {
      const s = setup({ live: true });
      s.begin();
      await tick();
      const speech = audio(words(amps(10, 2))); // about 4 s of speech
      const tone = roomTone(12_000, amp);
      await s.record(speech);
      await s.record(tone);
      expect(s.engine.calls.length).toBe(1); // queued before release
      const result = await s.finish();
      expect(result.ok).toBe(true);
      expect(s.engine.calls.length).toBe(1); // nothing but room tone is left for release
      // the segment is cut where the pause is 500 ms old (3900 ms of speech + 200 ms): exactly that slice of the input
      const input = new Int16Array(speech.length + tone.length);
      input.set(speech);
      input.set(tone, speech.length);
      expect(s.engine.calls[0]!.samples).toEqual(input.slice(0, 4100 * SPM));
    }
  });
});

describe('Transcriber: pauses (D39)', () => {
  it('by default a pause cuts only after 6 s of speech; a long silence inside a segment is shortened to 1 s', async () => {
    const pieces: Piece[] = [...words(amps(10, 2)), [4000, 0], ...words(amps(10, 3)), [900, 0], ...words(amps(2, 5))];
    const r = await dictate(pieces, { deps: { params: {} } });
    const ms = r.engine.calls.map((c) => c.samples.length / SPM);
    // 3.9 s of speech, 1 s of the 4 s pause, 3.9 s of speech and 200 ms up to the cut; then the tail.
    expect(ms).toEqual([3900 + 1000 + 3900 + 200, 500 + 700]);
    expect(r.result).toMatchObject({
      ok: true,
      value: { text: [...amps(10, 2), ...amps(10, 3), ...amps(2, 5)].map(word).join(' ') },
    });
  });

  it('tells the filter how long the silence before each segment was', async () => {
    const seen: unknown[] = [];
    const pieces: Piece[] = [...words(amps(10, 2)), [1500, 0], ...words(amps(10, 3)), [700, 0], ...words(amps(2, 5))];
    await dictate(pieces, { deps: { filter: (i) => (seen.push(i.pausesMs), defaultFilter(i)) } });
    expect(seen).toEqual([[0, 1500, 700]]);
  });
});

describe('Transcriber: silence at the edges of a segment is not sent', () => {
  it('a click in the room tone: the tail ends 500 ms after the click, the room tone after it is not sent', async () => {
    const parts = [audio(words(amps(10, 2))), roomTone(6000, 20), audio([[300, 3000]]), roomTone(3000, 20)];
    const input = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      input.set(p, at);
      at += p.length;
    }
    const s = setup({ live: true });
    s.begin();
    await tick();
    await s.record(input);
    expect(s.engine.calls.length).toBe(1);
    const result = await s.finish();
    expect(result.ok).toBe(true);
    expect(s.engine.calls.length).toBe(2);
    // The tail starts at the last cut (4100 ms). Of the room tone before the click only the last 500 ms is sent (D39), and
    // it ends 500 ms after the click (9900–10 200 ms): not shorter (no speech lost), not longer.
    const ms = (a: number, b: number) => input.slice(a * SPM, b * SPM);
    expect(s.engine.calls.map((c) => c.samples)).toEqual([ms(0, 4100), ms(9400, 10_700)]);
  });
});

describe('Transcriber: live segmentation on and off', () => {
  it('gives the same text for the same audio', async () => {
    const live = await dictate(LONG, { live: true });
    const off = await dictate(LONG, { live: false });
    expect(live.result).toEqual({ ok: true, value: { text: LONG_TEXT, language: 'en', cutShort: null } });
    expect(off.result).toEqual(live.result);
    expect(live.engine.calls.length).toBeGreaterThan(1);
    expect(off.engine.calls.length).toBe(live.engine.calls.length);
  });

  it('off: the same segments as live, but nothing reaches the engine before release (D22)', async () => {
    const live = await dictate(LONG, { live: true });
    const off = await dictate(LONG, { live: false });
    expect(off.callsBeforeFinish).toBe(0);
    expect(off.engine.calls.length).toBeGreaterThan(1);
    expect(off.engine.calls.map((c) => Array.from(c.samples))).toEqual(
      live.engine.calls.map((c) => Array.from(c.samples)),
    );
  });

  it('live: the engine already works while recording; only the tail is left at release', async () => {
    const r = await dictate(LONG, { live: true });
    expect(r.callsBeforeFinish).toBeGreaterThanOrEqual(2);
    expect(r.engine.calls.length).toBe(r.callsBeforeFinish + 1);
    expect(r.logger.events('segment_transcribed').length).toBe(r.engine.calls.length);
  });

  it('live: a segment over 28 s is cut, and no segment exceeds 28 s', async () => {
    const pieces: Piece[] = [...words(amps(80, 2))]; // 31.9 s without a pause
    const live = await dictate(pieces, { live: true });
    const off = await dictate(pieces, { live: false });
    expect(live.engine.calls.length).toBe(2);
    for (const c of live.engine.calls) expect(c.samples.length).toBeLessThanOrEqual(28_000 * SPM);
    // The cut lands in a quiet gap between words, so the text is unchanged.
    expect(live.result).toEqual(off.result);
  });

  it('live: a stretch without speech is never sent to the engine', async () => {
    const pieces: Piece[] = [...words(amps(9, 2)), [31_000, 0], ...words(amps(3, 4))];
    const r = await dictate(pieces, { live: true });
    expect(r.result.ok).toBe(true);
    expect(r.engine.calls.length).toBe(2); // first speech, then the tail; the silent 28 s in between is skipped
  });

  it('without VAD: only the 28 s rule cuts; a 70 s recording gives segments of at most 28 s', async () => {
    const pieces: Piece[] = [...words(amps(175, 2))]; // 70 s of speech
    const r = await dictate(pieces, { live: true, vad: null });
    expect(r.engine.calls.length).toBe(3);
    for (const c of r.engine.calls) expect(c.samples.length).toBeLessThanOrEqual(28_000 * SPM);
    expect(r.engine.calls.reduce((n, c) => n + c.samples.length, 0)).toBe(audio(pieces).length);
    expect(r.callsBeforeFinish).toBe(0);
    expect(r.result.ok).toBe(true);
    expect(r.logger.events('transcription_started')[0]!.fields.liveSegments).toBe(false);
  });

  it('without VAD: a recording under 28 s is one segment, silence included', async () => {
    const pieces: Piece[] = [...words([2000, 3000]), [5000, 0], ...words([4000])];
    const r = await dictate(pieces, { live: true, vad: null });
    expect(r.engine.calls.length).toBe(1);
    expect(r.engine.calls[0]!.samples.length).toBe(audio(pieces).length);
    expect(r.result).toEqual({ ok: true, value: { text: 'w2 w3 w4', language: 'en', cutShort: null } });
  });

  it('a VAD that fails to start: logged, and the recording is transcribed without it', async () => {
    const vad: Vad = { createStream: () => Promise.reject(new Error('no vad')) };
    const r = await dictate(words([2000, 3000]), { vad });
    expect(r.result).toEqual({ ok: true, value: { text: 'w2 w3', language: 'en', cutShort: null } });
    expect(r.logger.errors()).toEqual(['internal']);
  });
});

describe('Transcriber: pre-checks (step 4)', () => {
  it('silence → no_speech, engine not run', async () => {
    const r = await dictate([[3000, 0]]);
    expect(r.result).toEqual({ ok: false, error: 'no_speech' });
    expect(r.engine.calls.length).toBe(0);
  });

  it('nothing recorded → no_speech', async () => {
    const r = await dictate([]);
    expect(r.result).toEqual({ ok: false, error: 'no_speech' });
  });

  it('peak below −50 dBFS → no_speech even when the VAD hears speech', async () => {
    const r = await dictate([[2000, 100]], { vad: new FakeVad({ threshold: 50 }) }); // 100/32768 ≈ −50.3 dBFS
    expect(r.result).toEqual({ ok: false, error: 'no_speech' });
    const loud = await dictate([[2000, 110]], { vad: new FakeVad({ threshold: 50 }) }); // ≈ −49.5 dBFS
    expect(loud.engine.calls.length).toBe(1);
  });

  it('less than 250 ms of speech → no_speech; 250 ms is enough', async () => {
    expect(
      (
        await dictate([
          [500, 0],
          [240, 3000],
          [500, 0],
        ])
      ).result,
    ).toEqual({ ok: false, error: 'no_speech' });
    expect(
      (
        await dictate([
          [500, 0],
          [250, 3000],
          [500, 0],
        ])
      ).result,
    ).toEqual({
      ok: true,
      value: { text: 'w3', language: 'en', cutShort: null },
    });
  });

  it('without VAD the whole recording counts as speech', async () => {
    expect((await dictate([[240, 3000]], { vad: null })).result).toEqual({ ok: false, error: 'no_speech' });
    expect((await dictate([[300, 3000]], { vad: null })).result.ok).toBe(true);
  });

  it('a live segment already queued is dropped when the pre-checks fail', async () => {
    // Speech heard by a sensitive VAD at a level below −50 dBFS: cut live, then refused at release.
    const r = await dictate(
      [
        [3500, 100],
        [800, 0],
        [500, 0],
      ],
      { vad: new FakeVad({ threshold: 50 }) },
    );
    expect(r.result).toEqual({ ok: false, error: 'no_speech' });
    expect(r.engine.calls.length).toBe(0);
  });

  it('live cuts hold back until 250 ms of speech: a short blip then a long pause never reaches the engine', async () => {
    const r = await dictate(
      [
        [100, 3000],
        [30_000, 0],
      ],
      { live: true },
    );
    expect(r.result).toEqual({ ok: false, error: 'no_speech' });
    expect(r.engine.calls.length).toBe(0);
  });
});

describe('Transcriber: auto language (step 6)', () => {
  it('reruns a segment detected as neither en nor nl, forced to speech.autoFallback', async () => {
    const engine = new ToneEngine();
    engine.detect = ['de'];
    const r = await dictate(words([2000, 3000]), { language: 'auto', engine });
    expect(engine.calls.map((c) => c.options.language)).toEqual(['auto', 'nl']);
    expect(r.result).toEqual({ ok: true, value: { text: 'w2 w3', language: 'nl', cutShort: null } });
  });

  it('keeps en or nl as detected', async () => {
    const engine = new ToneEngine();
    engine.detect = ['nl'];
    const r = await dictate(words([2000]), { language: 'auto', engine });
    expect(engine.calls.length).toBe(1);
    expect(r.result).toEqual({ ok: true, value: { text: 'w2', language: 'nl', cutShort: null } });
  });

  it('an engine that cannot force a language (Parakeet) skips the rerun and reports what it detected', async () => {
    const engine = new ToneEngine('parakeet');
    engine.detect = ['de'];
    const r = await dictate(words([2000]), { language: 'auto', engine });
    expect(engine.calls.length).toBe(1);
    expect(r.result).toEqual({ ok: true, value: { text: 'w2', language: 'de', cutShort: null } });
  });

  it('reruns per segment, only the segments that need it', async () => {
    const engine = new ToneEngine();
    engine.detect = ['en', 'fr', 'en'];
    const r = await dictate(LONG, { language: 'auto', engine, live: true });
    expect(r.result.ok).toBe(true);
    const langs = engine.calls.map((c) => c.options.language);
    expect(langs.slice(0, 3)).toEqual(['auto', 'auto', 'nl']);
  });

  it('a fixed language is passed as is and never rerun', async () => {
    const engine = new ToneEngine();
    engine.detect = ['de'];
    await dictate(words([2000]), { language: 'nl', engine });
    expect(engine.calls.map((c) => c.options.language)).toEqual(['nl']);
  });
});

describe('Transcriber: timeouts (step 7)', () => {
  it('per segment: 30 s + 3 × RTF × segment seconds; aborts with timeout', async () => {
    const engine = new ToneEngine();
    engine.hangAt.add(0);
    const s = setup({ engine, rtf: 2, live: false, vad: null });
    s.begin();
    await s.record(audio([[5000, 3000]]));
    const pending = s.finish();
    await tick();
    const limit = 30_000 + 3 * 2 * 5000;
    expect(engine.calls[0]!.options.timeoutMs).toBe(limit);
    expect(engine.calls[0]!.options.noProgressTimeoutMs).toBe(60_000);
    s.clock.advance(limit - 1);
    await tick();
    s.clock.advance(1);
    expect(await pending).toEqual({ ok: false, error: 'timeout' });
  });

  it('unknown RTF counts as 1', async () => {
    for (const rtf of [null, Number.NaN, 0]) {
      const r = await dictate([[2000, 3000]], { rtf, vad: null, live: false });
      expect(r.engine.calls[0]!.options.timeoutMs).toBe(30_000 + 3 * 2000);
    }
  });

  it('60 s without progress aborts with no_progress', async () => {
    const engine = new ToneEngine();
    engine.stallAt.add(0);
    const s = setup({ engine, vad: null, rtf: 10 }); // time limit 90 s, so the 60 s without progress comes first
    s.begin();
    await s.record(audio([[2000, 3000]]));
    const pending = s.finish();
    await tick();
    s.clock.advance(60_000);
    expect(await pending).toEqual({ ok: false, error: 'no_progress' });
  });

  it('shows long_forecast when the work left at release exceeds 5 minutes', async () => {
    const r = await dictate([[40_000, 3000]], { rtf: 10, vad: null });
    expect(r.forecasts).toEqual([7]); // 40 s × 10 = 400 s
    const fast = await dictate([[40_000, 3000]], { rtf: 7, vad: null }); // 280 s
    expect(fast.forecasts).toEqual([]);
  });
});

describe('Transcriber: errors and abort', () => {
  it('an engine error mid-queue cuts the dictation short: the earlier text, with cutShort (S32, D34)', async () => {
    const engine = new ToneEngine();
    engine.failAt.set(1, 'crashed');
    const r = await dictate(LONG, { engine, live: true });
    expect(r.result).toEqual({
      ok: true,
      value: { text: amps(10, 2).map(word).join(' '), language: 'en', cutShort: 'crashed' },
    });
    expect(engine.calls.length).toBe(2);
  });

  it('an engine error on the first segment ends the dictation with that error', async () => {
    const engine = new ToneEngine();
    engine.failAt.set(0, 'crashed');
    const r = await dictate(LONG, { engine, live: true });
    expect(r.result).toEqual({ ok: false, error: 'crashed' });
    expect(engine.calls.length).toBe(1);
  });

  it('abort() while finishing cancels the running segment', async () => {
    const engine = new ToneEngine();
    engine.hangAt.add(0);
    const s = setup({ engine, vad: null });
    s.begin();
    await s.record(audio([[2000, 3000]]));
    const pending = s.finish();
    await tick();
    s.t.abort();
    expect(await pending).toEqual({ ok: false, error: 'cancelled' });
  });

  it('the finish signal aborting cancels too, also when it is aborted already', async () => {
    const engine = new ToneEngine();
    engine.hangAt.add(0);
    const s = setup({ engine, vad: null });
    s.begin();
    await s.record(audio([[2000, 3000]]));
    const ac = new AbortController();
    const pending = s.finish(ac.signal);
    await tick();
    ac.abort();
    expect(await pending).toEqual({ ok: false, error: 'cancelled' });

    const again = setup();
    again.begin();
    await again.record(audio([[2000, 3000]]));
    const done = new AbortController();
    done.abort();
    expect(await again.finish(done.signal)).toEqual({ ok: false, error: 'cancelled' });
  });

  it('abort mid-queue while recording: the running segment is cancelled, finish reports cancelled', async () => {
    const engine = new ToneEngine();
    engine.hangAt.add(0);
    const s = setup({ engine });
    s.begin();
    await tick();
    await s.record(audio(LONG.slice(0, 22)));
    expect(engine.calls.length).toBe(1);
    s.t.abort();
    s.t.push(audio([[1000, 3000]])); // ignored: no dictation
    expect(await s.finish()).toEqual({ ok: false, error: 'cancelled' });
    expect(engine.calls.length).toBe(1);
  });

  it('abort while the VAD is still starting: the stream is closed once it arrives', async () => {
    const vad = new FakeVad();
    const s = setup({ vad });
    s.begin();
    s.t.push(audio([[1000, 3000]]));
    const pending = s.finish();
    s.t.abort();
    expect(await pending).toEqual({ ok: false, error: 'cancelled' });
    await tick();
    expect(vad.streams[0]!.disposed).toBe(true);
  });

  it('a new begin() abandons the previous dictation and its VAD stream', async () => {
    const vad = new FakeVad();
    const s = setup({ vad });
    s.begin();
    s.begin();
    await tick();
    expect(vad.streams.length).toBe(2);
    expect(vad.streams[0]!.disposed).toBe(true);
    await s.record(audio(words([2000])));
    expect(await s.finish()).toEqual({ ok: true, value: { text: 'w2', language: 'en', cutShort: null } });
    expect(vad.streams[1]!.disposed).toBe(true);
  });

  it('finish() without begin() reports cancelled', async () => {
    expect(await setup().finish()).toEqual({ ok: false, error: 'cancelled' });
  });
});

describe('Transcriber: join, filter, formatter, progress and logging', () => {
  it('passes the segments in order to the filter, then formats the result', async () => {
    const seen: unknown[] = [];
    const r = await dictate(LONG, {
      deps: {
        filter: (input) => {
          seen.push(input);
          return { text: defaultFilter(input).text, segmentsDropped: 2 };
        },
        format: (text) => text.toUpperCase(),
      },
    });
    expect(r.result).toEqual({ ok: true, value: { text: LONG_TEXT.toUpperCase(), language: 'en', cutShort: null } });
    const input = seen[0] as { segments: { text: string }[]; speechMs: number; audioMs: number };
    expect(input.segments.map((x) => x.text.trim()).join(' ')).toBe(LONG_TEXT);
    expect(input.audioMs).toBe(audio(LONG).length / SPM);
    expect(input.speechMs).toBeGreaterThan(12_000);
    expect(r.logger.events('transcription_finished')[0]!.fields.segmentsDropped).toBe(2);
  });

  it('empty after the filter, or after the formatter → no_speech', async () => {
    const empty = await dictate(words([2000]), { deps: { filter: () => ({ text: ' ', segmentsDropped: 1 }) } });
    expect(empty.result).toEqual({ ok: false, error: 'no_speech' });
    const blank = await dictate(words([2000]), { deps: { format: () => '  ' } });
    expect(blank.result).toEqual({ ok: false, error: 'no_speech' });
  });

  it('the default filter joins with single spaces and trims', () => {
    expect(
      defaultFilter({ segments: [{ text: ' a ' }, { text: '' }, { text: 'b' }], speechMs: null, audioMs: 0 }),
    ).toEqual({ text: 'a b', segmentsDropped: 0 });
  });

  it('reports progress that only grows and ends at 1', async () => {
    const r = await dictate(LONG, { live: true });
    expect(r.progress.length).toBeGreaterThan(1);
    for (let i = 1; i < r.progress.length; i++) expect(r.progress[i]!).toBeGreaterThan(r.progress[i - 1]!);
    expect(r.progress[r.progress.length - 1]).toBe(1);
  });

  it('logs started, each segment and finished, with no transcript text', async () => {
    const r = await dictate(LONG, { live: true, language: 'auto' });
    const started = r.logger.events('transcription_started')[0]!.fields;
    expect(started).toEqual({
      dictationId: 'd1',
      engine: 'fake',
      model: 'test-model',
      language: 'auto',
      quality: 'fast',
      liveSegments: true,
    });
    const seg = r.logger.events('segment_transcribed')[0]!.fields;
    expect(Object.keys(seg).sort()).toEqual(['audioMs', 'dictationId', 'index', 'ms', 'queueLength']);
    const fin = r.logger.events('transcription_finished')[0]!.fields;
    expect(fin).toMatchObject({ dictationId: 'd1', chars: LONG_TEXT.length, detectedLanguage: 'en' });
    expect(r.logger.text()).not.toMatch(/w\d w\d/);
  });

  it('drops the audio it was given: what the engine got is zeroed once it is done', async () => {
    const r = await dictate(words([2000, 3000]), { vad: null });
    // ToneEngine keeps its own copy; the pipeline's copy is the one passed in, checked via a spy engine.
    expect(r.result.ok).toBe(true);
    const seen: Int16Array[] = [];
    const spy = new ToneEngine();
    const orig = spy.transcribe.bind(spy);
    spy.transcribe = (a, o, sig) => {
      seen.push(a.samples);
      return orig(a, o, sig);
    };
    await dictate(words([2000, 3000]), { engine: spy, vad: null });
    expect(seen[0]!.every((x) => x === 0)).toBe(true);
  });
});

/**
 * Like the real Silero stream (`SherpaVadStream`), holds a speech end back until a new start or `holdMs` of further
 * audio, so the end can first arrive in the flush at stop (S30c, #70).
 */
class HoldingVad implements Vad {
  readonly inner = new FakeVad();
  constructor(private readonly holdMs = 814) {}
  async createStream(): Promise<VadStream> {
    const inner = await this.inner.createStream();
    let fed = 0;
    let held: VadEvent | null = null;
    const pass = (events: VadEvent[]): VadEvent[] => {
      const out: VadEvent[] = [];
      for (const ev of events) {
        if (ev.kind === 'speechEnd') held = ev;
        else {
          if (held !== null) out.push(held);
          held = null;
          out.push(ev);
        }
      }
      if (held !== null && fed / SPM >= held.atMs + this.holdMs) {
        out.push(held);
        held = null;
      }
      return out;
    };
    return {
      push: (samples) => {
        fed += samples.length;
        return pass(inner.push(samples));
      },
      flush: () => {
        const out = pass(inner.flush());
        if (held !== null) out.push(held);
        held = null;
        return out;
      },
      dispose: () => inner.dispose(),
    };
  }
}

/**
 * Like HoldingVad, and a speech start is also reported only `delayMs` after it happened (SherpaVadStream's
 * DETECTION_LATENCY_MS, about 314 ms), so a word shorter than that is reported only by the flush.
 */
class DelayedStartVad implements Vad {
  readonly inner = new FakeVad();
  constructor(
    private readonly delayMs = 314,
    private readonly holdMs = 814,
  ) {}
  async createStream(): Promise<VadStream> {
    const inner = await this.inner.createStream();
    let fed = 0;
    let queue: VadEvent[] = [];
    const releasable = (i: number): boolean => {
      const ev = queue[i]!;
      const nowMs = fed / SPM;
      if (ev.kind === 'speechStart') return nowMs >= ev.atMs + this.delayMs;
      return nowMs >= ev.atMs + this.holdMs || (i + 1 < queue.length && releasable(i + 1));
    };
    const drain = (): VadEvent[] => {
      const out: VadEvent[] = [];
      while (queue.length > 0 && releasable(0)) out.push(queue.shift()!);
      return out;
    };
    return {
      push: (samples) => {
        fed += samples.length;
        queue.push(...inner.push(samples));
        return drain();
      },
      flush: () => {
        const out = [...drain(), ...queue, ...inner.flush()];
        queue = [];
        return out;
      },
      dispose: () => inner.dispose(),
    };
  }
}

const SPEECH_4S = words(amps(10, 2)); // 3.9 s of speech

describe('Transcriber: the stop (S30c, #70)', () => {
  it('speech whose end the VAD reports only in the flush still reaches the engine', async () => {
    // A cut the flush makes (a pause of 500 ms or more after 3 s of speech) used to be dropped while the segmenter
    // moved past it, so nothing was left for the tail: no segment at all.
    for (const stopAfterMs of [550, 650, 800]) {
      const r = await dictate([[300, 0], ...SPEECH_4S, [stopAfterMs, 0]], { vad: new HoldingVad() });
      expect(r.result, `stop ${stopAfterMs} ms after the speech`).toEqual({
        ok: true,
        value: { text: amps(10, 2).map(word).join(' '), language: 'en', cutShort: null },
      });
    }
  });

  it('a word shorter than the start delay, after a pause, is kept when the flush reports the cut and the word', async () => {
    // 3.9 s of speech, 600 ms of pause, a 200 ms word, stop: the real VAD reports the cut and the word's start and
    // end only in the flush. Dropping the flush's cuts leaves the 3.9 s of speech without a segment.
    const r = await dictate([[300, 0], ...SPEECH_4S, [520, 0], [200, 4000], [50, 0]], { vad: new DelayedStartVad() });
    expect(r.result).toEqual({
      ok: true,
      value: { text: [...amps(10, 2), 4000].map(word).join(' '), language: 'en', cutShort: null },
    });
  });

  it('speech that runs into the stop ends up in the tail segment', async () => {
    const r = await dictate([[300, 0], ...SPEECH_4S, [1500, 0], ...words([4000, 5000, 6000])], {
      vad: new HoldingVad(),
    });
    expect(r.result.ok && r.result.value.text).toBe([...amps(10, 2), 4000, 5000, 6000].map(word).join(' '));
    expect(r.engine.calls.length).toBe(2);
    expect(hear(r.engine.calls[1]!.samples)).toEqual(['w4', 'w5', 'w6']);
  });

  it('two dictations in a row on one pipeline give the same segments', async () => {
    const s = setup({ vad: new HoldingVad() });
    const pieces: Piece[] = [[300, 0], ...LONG, ...SPEECH_4S, [600, 0]];
    const run = async (id: string) => {
      s.t.begin(id, { language: 'en', quality: 'fast', live: true });
      await tick();
      await s.record(audio(pieces));
      const from = s.engine.calls.length;
      const result = await s.finish();
      return { result, segments: s.engine.calls.slice(from).map((c) => c.samples) };
    };
    const first = await run('d1');
    const second = await run('d2');
    expect(first.result.ok).toBe(true);
    expect(second.result).toEqual(first.result);
    expect(second.segments.length).toBe(first.segments.length);
    second.segments.forEach((seg, i) => expect(seg).toEqual(first.segments[i]));
  });
});

describe('Transcriber: the VAD hears a gained copy (D30)', () => {
  // Speech at amplitude 600 (about −35 dBFS): below the fake VAD's threshold (1000) unless the gain lifts it.
  const quiet = (pieces: Piece[]): Piece[] => pieces.map(([ms, amp]) => [ms, amp === 0 ? 0 : 600]);
  const ones = (n: number) => Array<number>(n).fill(1);

  it('finds quiet speech, and the engine receives the original samples, bit for bit', async () => {
    const pieces = quiet([...words(ones(12)), [900, 0], ...words(ones(8)), [200, 0]]);
    const input = audio(pieces);
    const r = await dictate(pieces, { live: true });
    expect(r.result.ok).toBe(true);
    expect(r.engine.calls.length).toBe(2);
    // Speech 0..4700 ms, a pause, speech 5600..8700 ms, 200 ms of silence. The pause cut sits 200 ms after the first
    // speech end (4900). Of the 700 ms of silence between that and the next speech the last 500 ms is sent (D39);
    // the tail would only lose silence beyond 500 ms after the last speech (there is only 200 ms).
    const ms = (a: number, b: number) => input.slice(a * SPM, b * SPM);
    expect(r.engine.calls.map((c) => c.samples)).toEqual([ms(0, 4900), ms(5100, 8900)]);
  });

  it('logs speechMs, rmsDbfs and vadGainDb', async () => {
    const pieces = quiet(words(ones(10)));
    const r = await dictate(pieces);
    const fin = r.logger.events('transcription_finished')[0]!.fields;
    const input = audio(pieces);
    const rms = Math.sqrt(input.reduce((n, x) => n + x * x, 0) / input.length);
    expect(fin['rmsDbfs']).toBeCloseTo(20 * Math.log10(rms / 32768), 1);
    expect(fin['speechMs']).toBeGreaterThan(3500);
    expect(fin['vadGainDb']).toBeGreaterThan(20);
    expect(fin['vadGainDb']).toBeLessThanOrEqual(30);
  });

  it('logs them on no_speech too, and null without a VAD or without sound', async () => {
    const r = await dictate([[2000, 0]]);
    expect(r.result).toEqual({ ok: false, error: 'no_speech' });
    expect(r.logger.events('transcription_finished')[0]!.fields).toMatchObject({
      chars: 0,
      speechMs: 0,
      rmsDbfs: null,
      vadGainDb: 30,
    });
    const off = await dictate(words([2000]), { vad: null });
    expect(off.logger.events('transcription_finished')[0]!.fields).toMatchObject({ speechMs: null, vadGainDb: null });
  });
});
