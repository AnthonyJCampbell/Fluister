// ParakeetEngine's error paths and the restart behaviour of §4.4.4, through the real host loop (in-process) with a
// stand-in for sherpa-onnx.
import type { InstalledModel, TranscribeOptions } from '@fluister/core/contracts/engine';
import { FakeClock } from '@fluister/core/contracts/fakes/index';
import { SerialQueue } from '@fluister/core/transcribe/queue';
import { afterEach, describe, expect, it } from 'vitest';
import { ParakeetEngine, parakeetFiles, type SpeechHostLink } from './engine';
import { FAKE_TEXT, fakeSherpa } from './fake-sherpa.test-util';
import { STUB_VAD_MODEL } from '../vad/engine-files.test-util';
import type { SherpaHostModule } from './host';
import { inProcessHost } from './in-process-host.test-util';
import type { FromHost, ToHost } from './protocol';
import { superviseHost, type SupervisedHost } from './supervisor';

const model: InstalledModel = {
  id: 'parakeet-tdt-0.6b-v3-int8',
  engine: 'parakeet',
  files: ['p/encoder.int8.onnx', 'p/decoder.int8.onnx', 'p/joiner.int8.onnx', 'p/tokens.txt'],
  builtIn: false,
};
const speech = { samples: Int16Array.from({ length: 16000 }, (_, i) => (i % 7) * 100), sampleRate: 16000 as const };
const opts = (o: Partial<TranscribeOptions> = {}): TranscribeOptions => ({
  language: 'en',
  quality: 'fast',
  timeoutMs: 10_000,
  noProgressTimeoutMs: 60_000,
  ...o,
});
const signal = () => new AbortController().signal;

let hosts: SupervisedHost[] = [];
afterEach(() => {
  hosts.forEach((h) => h.stop());
  hosts = [];
});

function setup(
  o: { sherpa?: () => SherpaHostModule; vad?: string | null; resolve?: (f: string) => string | null } = {},
) {
  let decodeMs = 5;
  const sherpa = o.sherpa ?? (() => fakeSherpa({ decodeMs: () => decodeMs }));
  let spawned = 0;
  const host = superviseHost({
    spawn: () => {
      spawned++;
      return inProcessHost(sherpa);
    },
  });
  hosts.push(host);
  host.start();
  const engine = new ParakeetEngine(host, {
    resolveFile: (_m, f) => (o.resolve ? o.resolve(f) : `C:\\models\\${f}`),
    vadModel: o.vad === undefined ? STUB_VAD_MODEL : o.vad,
    threads: 4,
  });
  return {
    host,
    engine,
    spawned: () => spawned,
    setDecodeMs: (ms: number) => (decodeMs = ms),
  };
}

const waitFor = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(cond()).toBe(true);
};

/** A host that loads at once and never answers anything else by itself; the engine's timers run on a FakeClock. */
function silentHost() {
  const clock = new FakeClock(0);
  const sent: ToHost[] = [];
  const listeners: ((m: FromHost) => void)[] = [];
  const state = { restarts: 0 };
  const answer = (m: FromHost) => listeners.forEach((l) => l(m));
  const link: SpeechHostLink = {
    send(m) {
      sent.push(m);
      if (m.type === 'load') queueMicrotask(() => answer({ type: 'loaded', id: m.id, ms: 0 }));
      return true;
    },
    onMessage: (l) => {
      listeners.push(l);
      return () => undefined;
    },
    onExit: () => () => undefined,
    onReady: () => () => undefined,
    whenReady: () => Promise.resolve(true),
    restart: () => void state.restarts++,
  };
  const engine = new ParakeetEngine(link, {
    resolveFile: (_m, f) => f,
    vadModel: null,
    threads: 4,
    timers: {
      setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
      clearTimeout: (cancel) => (cancel as () => void)(),
    },
  });
  return { clock, sent, state, link, engine, answer };
}

const flush = () => new Promise((r) => setImmediate(r));

describe('parakeetFiles', () => {
  it('finds the four files by name', () => {
    expect(parakeetFiles(model, (f) => `/m/${f}`)).toEqual({
      encoder: '/m/p/encoder.int8.onnx',
      decoder: '/m/p/decoder.int8.onnx',
      joiner: '/m/p/joiner.int8.onnx',
      tokens: '/m/p/tokens.txt',
    });
  });

  it('refuses a model with a file missing, doubled or not on disk', () => {
    expect(parakeetFiles({ ...model, files: model.files.slice(1) }, (f) => f)).toBeNull();
    expect(parakeetFiles({ ...model, files: [...model.files, 'q/encoder.fp32.onnx'] }, (f) => f)).toBeNull();
    expect(parakeetFiles(model, (f) => (f.endsWith('tokens.txt') ? null : f))).toBeNull();
  });
});

describe('ParakeetEngine', () => {
  it('loads, self-tests and transcribes; the transcript has the requested language', async () => {
    const { engine } = setup();
    expect(await engine.load(model)).toEqual({ ok: true, value: undefined });
    const st = await engine.selfTest();
    expect(st.ok && st.value.cpuVariant).toBeNull();
    expect(await engine.transcribe(speech, opts({ language: 'nl' }), signal())).toEqual({
      ok: true,
      value: { language: 'nl', speechMs: null, segments: [{ text: FAKE_TEXT }] },
    });
  });

  it('reports no language for auto, and no segments for silence', async () => {
    const { engine } = setup();
    await engine.load(model);
    const r = await engine.transcribe(
      { samples: new Int16Array(1600), sampleRate: 16000 },
      opts({ language: 'auto' }),
      signal(),
    );
    expect(r).toEqual({ ok: true, value: { language: '', speechMs: null, segments: [] } });
  });

  it('answers empty audio without a decode', async () => {
    const { engine } = setup();
    await engine.load(model);
    const r = await engine.transcribe({ samples: new Int16Array(0), sampleRate: 16000 }, opts(), signal());
    expect(r.ok && r.value.segments).toEqual([]);
  });

  it('refuses a whisper model and a model whose files are missing as model_invalid', async () => {
    const { engine } = setup();
    expect(await engine.load({ ...model, engine: 'whisper' })).toEqual({ ok: false, error: 'model_invalid' });
    expect(await engine.load({ ...model, files: ['p/tokens.txt'] })).toEqual({ ok: false, error: 'model_invalid' });
  });

  it('says model_invalid when sherpa cannot open the model or the VAD', async () => {
    const a = setup({ resolve: (f) => `C:\\missing\\${f}` });
    expect(await a.engine.load(model)).toEqual({ ok: false, error: 'model_invalid' });
    const b = setup({ vad: 'C:\\missing\\silero_vad.onnx' });
    expect(await b.engine.load(model)).toEqual({ ok: false, error: 'model_invalid' });
  });

  it('says engine_missing when sherpa-onnx itself cannot be loaded', async () => {
    const { engine } = setup({
      sherpa: () => {
        throw new Error('no addon');
      },
    });
    expect(await engine.load(model)).toEqual({ ok: false, error: 'engine_missing' });
  });

  it('says model_invalid for transcribe and selfTest before a model is loaded', async () => {
    const { engine } = setup();
    expect(await engine.transcribe(speech, opts(), signal())).toEqual({ ok: false, error: 'model_invalid' });
    expect(await engine.selfTest()).toEqual({ ok: false, error: 'model_invalid' });
  });

  it('self-tests without a VAD model too', async () => {
    const { engine } = setup({ vad: null });
    await engine.load(model);
    expect((await engine.selfTest()).ok).toBe(true);
  });

  it('returns cancelled at once when aborted mid-decode, and the next request still works', async () => {
    const { engine, setDecodeMs } = setup();
    await engine.load(model);
    setDecodeMs(300);
    const ac = new AbortController();
    const pending = engine.transcribe(speech, opts(), ac.signal);
    setTimeout(() => ac.abort(), 20);
    expect(await pending).toEqual({ ok: false, error: 'cancelled' });
    setDecodeMs(5);
    expect((await engine.transcribe(speech, opts(), signal())).ok).toBe(true);
  });

  it('host dies mid-decode → crashed; the host restarts, the model reloads, the next decode works', async () => {
    const { host, engine, spawned, setDecodeMs } = setup();
    await engine.load(model);
    setDecodeMs(10_000);
    const pending = engine.transcribe(speech, opts(), signal());
    await new Promise((r) => setTimeout(r, 30));
    host.restart(); // the same as a crash: the process is gone
    expect(await pending).toEqual({ ok: false, error: 'crashed' });
    setDecodeMs(5);
    await waitFor(() => spawned() === 2);
    expect(await engine.transcribe(speech, opts(), signal())).toEqual({
      ok: true,
      value: { language: 'en', speechMs: null, segments: [{ text: FAKE_TEXT }] },
    });
  });

  it('a missed deadline → timeout, and a fresh host takes the next request', async () => {
    const { engine, spawned, setDecodeMs } = setup();
    await engine.load(model);
    setDecodeMs(10_000);
    expect(await engine.transcribe(speech, opts({ timeoutMs: 50 }), signal())).toEqual({ ok: false, error: 'timeout' });
    setDecodeMs(5);
    await waitFor(() => spawned() === 2);
    expect((await engine.transcribe(speech, opts(), signal())).ok).toBe(true);
  });

  it("restarts a hung host although core's queue, with the same time limit, aborts the request first", async () => {
    const { clock, state, engine } = silentHost();
    await engine.load(model);
    const queue = new SerialQueue<unknown>(clock, 60_000);
    queue.add({ run: (s) => engine.transcribe(speech, opts({ timeoutMs: 1000 }), s), timeoutMs: 1000 });
    const result = queue.close();
    await flush();
    clock.advance(1000);
    expect(await result).toEqual({ ok: false, error: 'timeout' });
    expect(state.restarts).toBe(1);
    clock.advance(10_000);
    expect(state.restarts).toBe(1);
  });

  it('does not restart when the answer to a cancelled request still arrives in time', async () => {
    const { clock, sent, state, engine, answer } = silentHost();
    await engine.load(model);
    const ac = new AbortController();
    const pending = engine.transcribe(speech, opts({ timeoutMs: 1000 }), ac.signal);
    await flush();
    ac.abort();
    expect(await pending).toEqual({ ok: false, error: 'cancelled' });
    answer({ type: 'transcribed', id: sent.at(-1)!.id, text: 'late', ms: 1 });
    await flush();
    clock.advance(1000);
    expect(state.restarts).toBe(0);
  });

  it.each(['abort', 'deadline'] as const)(
    'sends nothing and restarts nothing for a request given up by %s while no host was ready',
    async (by) => {
      const { clock, sent, state, link, engine } = silentHost();
      await engine.load(model);
      let ready: (value: boolean) => void = () => undefined;
      const down = new Promise<boolean>((resolve) => (ready = resolve));
      link.whenReady = () => down;
      const ac = new AbortController();
      const pending = engine.transcribe(speech, opts({ timeoutMs: 1000 }), ac.signal);
      await flush();
      if (by === 'abort') ac.abort();
      else clock.advance(1000);
      expect(await pending).toEqual({ ok: false, error: by === 'abort' ? 'cancelled' : 'timeout' });
      ready(true);
      await flush();
      clock.advance(10_000);
      expect(sent.map((m) => m.type)).toEqual(['load']);
      expect(state.restarts).toBe(0);
    },
  );

  it('says crashed when the host is stopped for good', async () => {
    const { host, engine } = setup();
    await engine.load(model);
    host.stop();
    expect(await engine.transcribe(speech, opts(), signal())).toEqual({ ok: false, error: 'crashed' });
    expect(await engine.selfTest()).toEqual({ ok: false, error: 'crashed' });
  });

  it('dispose() unloads the model in the host and settles nothing twice', async () => {
    const { host, engine } = setup();
    const sent: ToHost['type'][] = [];
    const send = host.send.bind(host);
    host.send = (m) => {
      sent.push(m.type);
      return send(m);
    };
    await engine.load(model);
    await engine.dispose();
    expect(sent).toEqual(['load', 'unload']);
    expect(await engine.transcribe(speech, opts(), signal())).toEqual({ ok: false, error: 'model_invalid' });
  });

  it('does not reload after a restart once the model was disposed', async () => {
    const { host, engine, spawned } = setup();
    await engine.load(model);
    await engine.dispose();
    const sent: string[] = [];
    host.onMessage((m) => sent.push(m.type));
    host.restart();
    await waitFor(() => spawned() === 2 && sent.includes('ready'));
    await new Promise((r) => setTimeout(r, 30));
    expect(sent).toEqual(['ready']);
  });
});
