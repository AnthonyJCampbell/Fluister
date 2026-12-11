// SherpaVad's bookkeeping, against a scripted stand-in for sherpa's Vad (the real model: vad.engine/contract tests).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { STUB_VAD_MODEL } from './engine-files.test-util';
import {
  DETECTION_LATENCY_MS,
  SherpaVad,
  type SherpaVadConfig,
  type SherpaVadHandle,
  type SherpaVadModule,
} from './sherpa-vad';

/**
 * A window (512 samples) is speech when its first sample is non-zero. Detection starts after 2 speech windows and a
 * segment closes after 2 quiet windows, starting where sherpa would put it (here: the first speech window).
 */
class ScriptedVad implements SherpaVadHandle {
  static last: ScriptedVad | null = null;
  calls: number[] = [];
  queue: { start: number; samples: Float32Array }[] = [];
  flushed = false;
  private pos = 0;
  private run = 0;
  private quiet = 0;
  private start: number | null = null;
  private detected = false;

  constructor(
    readonly config: SherpaVadConfig,
    readonly bufferSeconds: number,
  ) {
    ScriptedVad.last = this;
  }

  acceptWaveform(samples: Float32Array): void {
    this.calls.push(samples.length);
    const speech = samples[0] !== 0;
    if (speech) {
      this.quiet = 0;
      this.start ??= this.pos;
      if (++this.run >= 2) this.detected = true;
    } else if (this.detected && ++this.quiet >= 2) {
      this.close(this.pos);
    } else if (!this.detected) {
      this.run = 0;
      this.start = null;
    }
    this.pos += samples.length;
  }
  private close(end: number): void {
    this.queue.push({ start: this.start!, samples: new Float32Array(end - this.start!) });
    this.detected = false;
    this.start = null;
    this.run = 0;
    this.quiet = 0;
  }
  isEmpty = () => this.queue.length === 0;
  isDetected = () => this.detected;
  front(external: boolean) {
    expect(external).toBe(false);
    return this.queue[0]!;
  }
  pop = () => void this.queue.shift();
  flush(): void {
    this.flushed = true;
    if (this.detected) this.close(this.pos);
  }
}

const sherpa: SherpaVadModule = { Vad: ScriptedVad };
const windows = (...speech: boolean[]) => {
  const out = new Int16Array(speech.length * 512);
  speech.forEach((s, i) => out.fill(s ? 1000 : 0, i * 512, (i + 1) * 512));
  return out;
};
const ms = (samples: number) => Math.round(samples / 16);

describe('SherpaVad', () => {
  it('creates sherpa Vad with the S1d settings and the model path', async () => {
    await new SherpaVad({ sherpa, model: STUB_VAD_MODEL }).createStream();
    const v = ScriptedVad.last!;
    expect(v.config).toEqual({
      sileroVad: {
        model: STUB_VAD_MODEL,
        threshold: 0.5,
        minSilenceDuration: 0.2,
        minSpeechDuration: 0.25,
        windowSize: 512,
        maxSpeechDuration: 600,
      },
      sampleRate: 16000,
      numThreads: 1,
      debug: false,
    });
  });

  it('refuses a missing or unreadable model before sherpa sees it, without the path in the error', async () => {
    ScriptedVad.last = null;
    for (const model of ['C:\\missing\\silero_vad.onnx', path.dirname(STUB_VAD_MODEL), '']) {
      await expect(new SherpaVad({ sherpa, model }).createStream()).rejects.toThrow(
        /^VAD model is missing or unreadable$/,
      );
    }
    expect(ScriptedVad.last).toBeNull();
  });

  it('feeds sherpa exactly one 512-sample window per call, whatever the frame size', async () => {
    const s = await new SherpaVad({ sherpa, model: STUB_VAD_MODEL, holdEndMs: 0 }).createStream();
    s.push(new Int16Array(1600));
    s.push(new Int16Array(100));
    expect(ScriptedVad.last!.calls).toEqual([512, 512, 512]);
    s.flush();
    expect(ScriptedVad.last!.calls).toEqual([512, 512, 512, 1700 - 1536]);
    expect(ScriptedVad.last!.flushed).toBe(true);
  });

  it('sends speechStart while speech is detected and speechEnd with the finished segment', async () => {
    const s = await new SherpaVad({ sherpa, model: STUB_VAD_MODEL, holdEndMs: 0 }).createStream();
    const audio = windows(false, false, true, true, true, false, false, false);
    const events = s.push(audio);
    expect(events).toEqual([
      // Estimated start, clamped at 0 this early in the stream.
      { kind: 'speechStart', atMs: 0 },
      { kind: 'speechEnd', atMs: ms(6 * 512) },
    ]);
    expect(s.flush()).toEqual([]);
  });

  it('uses the segment start when the segment closes before detection was seen', async () => {
    const s = await new SherpaVad({ sherpa, model: STUB_VAD_MODEL, holdEndMs: 0 }).createStream();
    // Speech starts at window 20, so the estimate (fed − 2 windows − 250 ms) is well after 0.
    const audio = windows(...Array<boolean>(20).fill(false), true, true, true, false, false);
    const events = s.push(audio);
    expect(events[0]!.kind).toBe('speechStart');
    expect(events[0]!.atMs).toBe(ms(22 * 512 - 1024 - 4000));
    expect(events[1]).toEqual({ kind: 'speechEnd', atMs: ms(24 * 512) });
  });

  it('ends speech that is still open at the flush', async () => {
    const s = await new SherpaVad({ sherpa, model: STUB_VAD_MODEL, holdEndMs: 0 }).createStream();
    expect(s.push(windows(true, true, true))).toEqual([{ kind: 'speechStart', atMs: 0 }]);
    expect(s.flush()).toEqual([{ kind: 'speechEnd', atMs: ms(3 * 512) }]);
  });

  it('ends speech sherpa drops at the flush at the end of the audio', async () => {
    const s = await new SherpaVad({ sherpa, model: STUB_VAD_MODEL, holdEndMs: 0 }).createStream();
    s.push(windows(true, true, true));
    ScriptedVad.last!.flush = () => undefined; // sherpa drops it
    expect(s.flush()).toEqual([{ kind: 'speechEnd', atMs: ms(3 * 512) }]);
  });

  it('never sends an event earlier than the one before', async () => {
    const s = await new SherpaVad({ sherpa, model: STUB_VAD_MODEL, holdEndMs: 0 }).createStream();
    const v = ScriptedVad.last!;
    v.queue.push({ start: 32000, samples: new Float32Array(16000) });
    v.queue.push({ start: 16000, samples: new Float32Array(100) }); // out of order: clamped
    const events = [...s.push(new Int16Array(512)), ...s.flush()];
    expect(events.map((e) => e.atMs)).toEqual([2000, 3000, 3000, 3000]);
  });

  it('holds a speech end back until a new start or enough audio after it, by default the live pause + latency', async () => {
    expect(DETECTION_LATENCY_MS).toBe(314);
    const s = await new SherpaVad({ sherpa, model: STUB_VAD_MODEL }).createStream();
    // Speech, a short pause, speech again: the end of the first stretch comes with the next start.
    const first = s.push(windows(true, true, true, false, false));
    expect(first).toEqual([{ kind: 'speechStart', atMs: 0 }]);
    const second = s.push(windows(false, true, true));
    expect(second.map((e) => e.kind)).toEqual(['speechEnd', 'speechStart']);
    expect(second[0]!.atMs).toBe(ms(4 * 512));
    // Then silence: the end is sent once 814 ms of audio have followed it.
    const quiet = Math.ceil((814 * 16) / 512) + 3;
    const third = s.push(windows(...Array<boolean>(quiet).fill(false)));
    expect(third.map((e) => e.kind)).toEqual(['speechEnd']);
    const end = third[0]!.atMs;
    expect(end).toBe(ms(9 * 512));
    expect(s.flush()).toEqual([]);
  });

  it('sends a held end at the flush', async () => {
    const s = await new SherpaVad({ sherpa, model: STUB_VAD_MODEL }).createStream();
    s.push(windows(true, true, true, false, false));
    expect(s.flush()).toEqual([{ kind: 'speechEnd', atMs: ms(4 * 512) }]);
  });

  it('does nothing after dispose', async () => {
    const s = await new SherpaVad({ sherpa, model: STUB_VAD_MODEL, holdEndMs: 0 }).createStream();
    s.dispose();
    expect(s.push(windows(true, true, true, false, false))).toEqual([]);
    expect(s.flush()).toEqual([]);
    expect(ScriptedVad.last!.calls).toEqual([]);
  });
});
