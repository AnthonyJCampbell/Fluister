// Contract suite: Vad (SPEC §3.3). The harness supplies samples that are clearly speech and clearly silence for this
// detector (a real VAD needs recorded speech; the fake accepts a tone).
import type { Vad, VadEvent } from '../ports';
import { check, checkEqual, type SuiteApi } from './harness';

export interface VadHarness {
  vad: Vad;
  /** At least 1 s of speech, 16 kHz mono. */
  speech: Int16Array;
  /** At least 1 s of silence. */
  silence: Int16Array;
  cleanup?(): Promise<void> | void;
}

function feed(push: (s: Int16Array) => VadEvent[], samples: Int16Array, frame = 1600): VadEvent[] {
  const out: VadEvent[] = [];
  for (let i = 0; i < samples.length; i += frame) out.push(...push(samples.subarray(i, i + frame)));
  return out;
}

function checkWellFormed(events: VadEvent[]): void {
  let inSpeech = false;
  let last = -Infinity;
  for (const e of events) {
    check(e.atMs >= last, `events out of order at ${e.atMs} ms`);
    check(e.kind === (inSpeech ? 'speechEnd' : 'speechStart'), `${e.kind} at ${e.atMs} ms does not alternate`);
    inSpeech = !inSpeech;
    last = e.atMs;
  }
  check(!inSpeech, 'speech never ended after flush()');
}

export function vadSuite(t: SuiteApi, create: () => Promise<VadHarness> | VadHarness): void {
  const withVad = (fn: (h: VadHarness) => Promise<void>) => async () => {
    const h = await create();
    try {
      await fn(h);
    } finally {
      await h.cleanup?.();
    }
  };

  t.describe('Vad contract', () => {
    t.it(
      'reports no speech in silence',
      withVad(async (h) => {
        const s = await h.vad.createStream();
        const events = [...feed((x) => s.push(x), h.silence), ...s.flush()];
        s.dispose();
        checkEqual(events, [], 'events for silence');
      }),
    );

    t.it(
      'reports speech as alternating start/end events in time order',
      withVad(async (h) => {
        const s = await h.vad.createStream();
        const events = [
          ...feed((x) => s.push(x), h.silence),
          ...feed((x) => s.push(x), h.speech),
          ...feed((x) => s.push(x), h.silence),
          ...s.flush(),
        ];
        s.dispose();
        check(events.length >= 2, `expected speech events, got ${events.length}`);
        checkWellFormed(events);
        const silenceMs = (h.silence.length / 16000) * 1000;
        const speechMs = (h.speech.length / 16000) * 1000;
        const first = events[0]!;
        check(first.atMs >= silenceMs - 300 && first.atMs <= silenceMs + speechMs, `speech starts at ${first.atMs} ms`);
      }),
    );

    t.it(
      'flush ends speech that is still going',
      withVad(async (h) => {
        const s = await h.vad.createStream();
        const events = [...feed((x) => s.push(x), h.speech), ...s.flush()];
        s.dispose();
        checkWellFormed(events);
        check(events.length >= 2, 'expected speechStart and speechEnd');
      }),
    );

    t.it(
      'does not depend on how the audio is split into frames',
      withVad(async (h) => {
        const audio = new Int16Array(h.silence.length + h.speech.length + h.silence.length);
        audio.set(h.silence);
        audio.set(h.speech, h.silence.length);
        audio.set(h.silence, h.silence.length + h.speech.length);
        const run = async (frame: number) => {
          const s = await h.vad.createStream();
          const ev = [...feed((x) => s.push(x), audio, frame), ...s.flush()];
          s.dispose();
          return ev;
        };
        const a = await run(1600);
        const b = await run(512);
        checkEqual(b.length, a.length, 'number of events for 100 ms vs 32 ms frames');
        a.forEach((e, i) => {
          check(Math.abs(e.atMs - b[i]!.atMs) <= 100, `event ${i} moved more than 100 ms with another frame size`);
        });
      }),
    );

    t.it(
      'streams are independent',
      withVad(async (h) => {
        const one = await h.vad.createStream();
        const two = await h.vad.createStream();
        feed((x) => one.push(x), h.speech);
        const events = [...feed((x) => two.push(x), h.silence), ...two.flush()];
        one.dispose();
        two.dispose();
        checkEqual(events, [], "second stream saw the first stream's speech");
      }),
    );
  });
}
