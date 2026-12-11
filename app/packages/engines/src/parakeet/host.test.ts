// The host loop's answers to every request, including malformed and out-of-order ones.
import { describe, expect, it } from 'vitest';
import { STUB_VAD_MODEL } from '../vad/engine-files.test-util';
import { fakeSherpa, FAKE_TEXT } from './fake-sherpa.test-util';
import { recognizerConfig, runSpeechHost, type SherpaHostModule } from './host';
import { type FromHost, toFrames, type ToHost } from './protocol';

const files = { encoder: 'C:\\m\\e.onnx', decoder: 'C:\\m\\d.onnx', joiner: 'C:\\m\\j.onnx', tokens: 'C:\\m\\t.txt' };
const load: ToHost = { type: 'load', id: 1, files, vadModel: STUB_VAD_MODEL, threads: 4 };

function start(sherpa: () => SherpaHostModule = () => fakeSherpa()) {
  const out: FromHost[] = [];
  let listener: (d: unknown) => void = () => undefined;
  runSpeechHost({ post: (m) => out.push(m), onMessage: (l) => (listener = l) }, sherpa, () => 1000);
  const send = (...msgs: unknown[]) => msgs.forEach((m) => listener(m));
  const answers = async (n: number) => {
    for (let i = 0; i < 100 && out.length < n + 1; i++) await new Promise((r) => setTimeout(r, 2));
    return out.slice(1);
  };
  return { out, send, answers };
}

describe('runSpeechHost', () => {
  it('says ready first', () => {
    expect(start().out).toEqual([{ type: 'ready' }]);
  });

  it('builds the recogniser config S1d measured with', () => {
    expect(recognizerConfig(files, 4)).toEqual({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: files.encoder, decoder: files.decoder, joiner: files.joiner },
        tokens: files.tokens,
        modelType: 'nemo_transducer',
        numThreads: 4,
        provider: 'cpu',
        debug: false,
      },
    });
  });

  it('answers in request order', async () => {
    const h = start();
    h.send(load, ...toFrames(2, Int16Array.of(5, 5, 5)), { type: 'selfTest', id: 3 }, { type: 'unload', id: 4 });
    expect(await h.answers(4)).toEqual([
      { type: 'loaded', id: 1, ms: 0 },
      { type: 'transcribed', id: 2, text: FAKE_TEXT, ms: 0 },
      { type: 'selfTested', id: 3, ms: 0 },
      { type: 'unloaded', id: 4 },
    ]);
  });

  it('refuses work before a load, and after an unload', async () => {
    const h = start();
    h.send(...toFrames(1, Int16Array.of(1)), { type: 'selfTest', id: 2 }, load, { type: 'unload', id: 3 });
    h.send(...toFrames(4, Int16Array.of(1)));
    expect(await h.answers(5)).toEqual([
      { type: 'failed', id: 1, error: 'not_loaded' },
      { type: 'failed', id: 2, error: 'not_loaded' },
      { type: 'loaded', id: 1, ms: 0 },
      { type: 'unloaded', id: 3 },
      { type: 'failed', id: 4, error: 'not_loaded' },
    ]);
  });

  it('answers a malformed request that has an id with bad_request, and ignores one without', async () => {
    const h = start();
    h.send({ type: 'load', id: 9 }, { type: 'nonsense' }, null, 'x');
    expect(await h.answers(1)).toEqual([{ type: 'failed', id: 9, error: 'bad_request' }]);
  });

  it('answers audio with a missing frame with bad_request', async () => {
    const h = start();
    const msgs = toFrames(2, new Int16Array(40000));
    h.send(load, ...msgs.filter((m) => !(m.type === 'audio' && m.seq === 1)));
    expect(await h.answers(2)).toEqual([
      { type: 'loaded', id: 1, ms: 0 },
      { type: 'failed', id: 2, error: 'bad_request' },
    ]);
  });

  it('says engine_missing when sherpa cannot be loaded, model_invalid when the model cannot', async () => {
    const a = start(() => {
      throw new Error('no addon');
    });
    a.send(load);
    expect(await a.answers(1)).toEqual([{ type: 'failed', id: 1, error: 'engine_missing' }]);
    const b = start();
    b.send({ ...load, files: { ...files, encoder: 'C:\\missing\\e.onnx' } }, ...toFrames(2, Int16Array.of(1)));
    expect(await b.answers(2)).toEqual([
      { type: 'failed', id: 1, error: 'model_invalid' },
      { type: 'failed', id: 2, error: 'not_loaded' },
    ]);
  });

  it('says model_invalid when the VAD model is missing, though sherpa itself would not complain', async () => {
    const h = start();
    h.send({ ...load, vadModel: 'C:\\missing\\silero_vad.onnx' });
    expect(await h.answers(1)).toEqual([{ type: 'failed', id: 1, error: 'model_invalid' }]);
  });

  it('says crashed when a decode throws', async () => {
    const sherpa = fakeSherpa();
    const create = sherpa.OfflineRecognizer.createAsync.bind(sherpa.OfflineRecognizer);
    sherpa.OfflineRecognizer.createAsync = async (c) => ({
      ...(await create(c)),
      decodeAsync: () => Promise.reject(new Error('onnxruntime')),
    });
    const h = start(() => sherpa);
    h.send(load, ...toFrames(2, Int16Array.of(1)), { type: 'selfTest', id: 3 });
    expect(await h.answers(3)).toEqual([
      { type: 'loaded', id: 1, ms: 0 },
      { type: 'failed', id: 2, error: 'crashed' },
      { type: 'failed', id: 3, error: 'crashed' },
    ]);
  });
});
