// Controls of the fake engine and fake VAD that later slices (S6, S30, S16a) rely on.
import { toneFrame } from '@fluister/core/contracts/fakes/index';
import { describe, expect, it } from 'vitest';
import { FakeSpeechEngine } from './speech-engine';
import { FakeVad } from './vad';

const model = { id: 'base-q5_1', engine: 'whisper' as const, files: ['m.bin'], builtIn: true };
const audio = { samples: new Int16Array(16_000), sampleRate: 16000 as const };
const options = { language: 'auto' as const, quality: 'fast' as const, timeoutMs: 1000, noProgressTimeoutMs: 1000 };

describe('FakeSpeechEngine', () => {
  it('needs a loaded model, records calls and returns the scripted text', async () => {
    const e = new FakeSpeechEngine();
    expect(await e.transcribe(audio, options, new AbortController().signal)).toEqual({
      ok: false,
      error: 'engine_missing',
    });
    await e.load(model);
    e.setTranscript(' Hallo. ');
    const r = await e.transcribe(audio, options, new AbortController().signal);
    expect(r.ok && r.value).toMatchObject({ language: 'en', speechMs: 1000, segments: [{ text: ' Hallo. ' }] });
    expect(e.calls.at(-1)).toEqual({ samples: 16_000, language: 'auto', quality: 'fast', timeoutMs: 1000 });
  });

  it('returns scripted engine errors, empty transcripts and load failures', async () => {
    const e = new FakeSpeechEngine();
    await e.load(model);
    e.setTranscript('crashed');
    expect(await e.transcribe(audio, options, new AbortController().signal)).toEqual({ ok: false, error: 'crashed' });
    e.setTranscript('   ');
    const empty = await e.transcribe(audio, options, new AbortController().signal);
    expect(empty.ok && empty.value.segments).toEqual([]);
    e.loadError = 'model_invalid';
    expect(await e.load(model)).toEqual({ ok: false, error: 'model_invalid' });
    expect(await e.selfTest()).toEqual({ ok: false, error: 'model_invalid' });
  });

  it('hang waits for the abort; dispose unloads', async () => {
    const e = new FakeSpeechEngine();
    await e.load(model);
    e.hang = true;
    const ac = new AbortController();
    const pending = e.transcribe(audio, options, ac.signal);
    ac.abort();
    expect(await pending).toEqual({ ok: false, error: 'cancelled' });
    await e.dispose();
    expect(e.disposed).toBe(true);
    expect(e.model).toBeNull();
  });
});

describe('FakeVad', () => {
  it('marks speech start and end at 10 ms resolution, ending after the quiet gap', async () => {
    const vad = new FakeVad({ minSilenceMs: 300 });
    const s = await vad.createStream();
    const events = [
      ...s.push(new Int16Array(16 * 500)), // 0–500 ms quiet
      ...s.push(toneFrame(1000, 8000)), // 500–1500 ms speech
      ...s.push(new Int16Array(16 * 200)), // 200 ms quiet: not enough to end
      ...s.push(toneFrame(500, 8000)), // 1700–2200 ms speech
      ...s.push(new Int16Array(16 * 400)), // 400 ms quiet: ends
    ];
    expect(events).toEqual([
      { kind: 'speechStart', atMs: 500 },
      { kind: 'speechEnd', atMs: 2200 },
    ]);
    expect(s.flush()).toEqual([]);
  });

  it('ignores audio after dispose', async () => {
    const s = await new FakeVad().createStream();
    s.dispose();
    expect(s.push(toneFrame(500, 8000))).toEqual([]);
    expect(s.flush()).toEqual([]);
  });
});
