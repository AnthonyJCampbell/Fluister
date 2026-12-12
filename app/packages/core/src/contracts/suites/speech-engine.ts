// Contract suite: SpeechEngine (SPEC §3.3). The harness supplies a fresh engine, a model it can load and a clip of
// speech; real engines use a fixture (e.g. jfk.wav), the fake any samples.
import type { InstalledModel, Pcm, SpeechEngine, TranscribeOptions } from '../engine';
import { check, checkEqual, checkError, checkOk, type SuiteApi } from './harness';

export interface SpeechEngineHarness {
  engine: SpeechEngine;
  model: InstalledModel;
  speech: Pcm;
  /** Ends the test (dispose is called by the suite). */
  cleanup?(): Promise<void> | void;
}

const IDS = ['whisper', 'parakeet', 'fake'];

const options = (o: Partial<TranscribeOptions> = {}): TranscribeOptions => ({
  language: 'en',
  quality: 'fast',
  timeoutMs: 120_000,
  noProgressTimeoutMs: 60_000,
  ...o,
});

export function speechEngineSuite(t: SuiteApi, create: () => Promise<SpeechEngineHarness> | SpeechEngineHarness): void {
  const withEngine = (fn: (h: SpeechEngineHarness) => Promise<void>) => async () => {
    const h = await create();
    try {
      await fn(h);
    } finally {
      await h.engine.dispose();
      await h.cleanup?.();
    }
  };

  t.describe('SpeechEngine contract', () => {
    t.it(
      'has a known id',
      withEngine(async (h) => {
        check(IDS.includes(h.engine.id), `id is ${h.engine.id}`);
      }),
    );

    t.it(
      'loads a model and passes its self-test',
      withEngine(async (h) => {
        checkOk(await h.engine.load(h.model), 'load()');
        const st = checkOk(await h.engine.selfTest(), 'selfTest()');
        check(st.ms >= 0, `selfTest ms is ${st.ms}`);
        check(st.cpuVariant === null || typeof st.cpuVariant === 'string', 'cpuVariant type');
      }),
    );

    t.it(
      'transcribes speech into segments with text',
      withEngine(async (h) => {
        checkOk(await h.engine.load(h.model), 'load()');
        const progress: number[] = [];
        const tr = checkOk(
          await h.engine.transcribe(
            h.speech,
            options({ onProgress: (f) => progress.push(f) }),
            new AbortController().signal,
          ),
          'transcribe()',
        );
        check(tr.segments.length > 0, 'no segments');
        check(
          tr.segments
            .map((s) => s.text)
            .join('')
            .trim().length > 0,
          'segments carry no text',
        );
        checkEqual(typeof tr.language, 'string', 'language type');
        check(tr.speechMs === null || tr.speechMs >= 0, `speechMs is ${String(tr.speechMs)}`);
        for (let i = 1; i < progress.length; i++) check(progress[i]! >= progress[i - 1]!, 'progress went backwards');
        for (const f of progress) check(f >= 0 && f <= 1, `progress ${f} outside 0..1`);
      }),
    );

    t.it(
      'returns cancelled when the signal is already aborted',
      withEngine(async (h) => {
        checkOk(await h.engine.load(h.model), 'load()');
        const ac = new AbortController();
        ac.abort();
        checkError(await h.engine.transcribe(h.speech, options(), ac.signal), 'cancelled', 'transcribe(aborted)');
      }),
    );

    t.it(
      'returns cancelled when aborted while working',
      withEngine(async (h) => {
        checkOk(await h.engine.load(h.model), 'load()');
        const ac = new AbortController();
        const pending = h.engine.transcribe(h.speech, options(), ac.signal);
        ac.abort();
        const r = await pending;
        // A very fast engine may already have finished; it must never report anything but ok or cancelled.
        if (!r.ok) checkEqual(r.error, 'cancelled', 'transcribe() aborted mid-way');
      }),
    );

    t.it(
      'can transcribe again after a cancel',
      withEngine(async (h) => {
        checkOk(await h.engine.load(h.model), 'load()');
        const ac = new AbortController();
        ac.abort();
        await h.engine.transcribe(h.speech, options(), ac.signal);
        checkOk(
          await h.engine.transcribe(h.speech, options(), new AbortController().signal),
          'transcribe after cancel',
        );
      }),
    );
  });
}
