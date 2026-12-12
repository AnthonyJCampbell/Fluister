// S14b (#72): the VAD stream is built only after the microphone has delivered its first frame, so the synchronous
// Silero set-up (55–600 ms of main-thread time on the demo laptop) never sits between key-down and the first frame.
import { FakeClock, FakeRecorder } from '@fluister/core/contracts/fakes/index';
import type { Vad, VadStream } from '@fluister/core/contracts/ports';
import { describe, expect, it } from 'vitest';
import { FIRST_FRAME_WAIT_MS, vadAfterFirstFrame } from './recorder';

const stream: VadStream = { push: () => [], flush: () => [], dispose: () => undefined };

function countingVad(): Vad & { built: number } {
  const v = {
    built: 0,
    createStream: async () => {
      v.built++;
      return stream;
    },
  };
  return v;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('vadAfterFirstFrame', () => {
  it('builds nothing until the first frame, then one stream after the first-frame listeners have run', async () => {
    const clock = new FakeClock(0);
    const recorder = new FakeRecorder(clock);
    const inner = countingVad();
    const vad = vadAfterFirstFrame(inner, recorder, clock);
    const order: string[] = [];
    recorder.on('firstFrame', () => order.push('cue'));

    let got: VadStream | null = null;
    void vad.createStream().then((s) => (got = s));
    await tick();
    expect(inner.built).toBe(0);

    expect((await recorder.start('d1', { id: null, label: null })).ok).toBe(true);
    clock.advance(200); // the fake recorder's first frame
    expect(order).toEqual(['cue']);
    expect(inner.built).toBe(0); // not inside the listener loop: the start cue goes out first
    await tick();
    expect(inner.built).toBe(1);
    expect(got).toBe(stream);
  });

  it('a lost microphone or no first frame at all still settles the stream (never left pending)', async () => {
    const clock = new FakeClock(0);
    const recorder = new FakeRecorder(clock);
    const inner = countingVad();
    const vad = vadAfterFirstFrame(inner, recorder, clock);

    recorder.micFrames = false;
    const p = vad.createStream();
    await recorder.start('d1', { id: null, label: null });
    clock.advance(FIRST_FRAME_WAIT_MS - 1);
    await tick();
    expect(inner.built).toBe(0);
    clock.advance(1);
    await expect(p).resolves.toBe(stream);
    expect(inner.built).toBe(1);

    const q = vad.createStream();
    recorder.loseMic();
    await expect(q).resolves.toBe(stream);
    expect(inner.built).toBe(2);
  });

  it('each stream waits for its own first frame; a failing VAD still rejects', async () => {
    const clock = new FakeClock(0);
    const recorder = new FakeRecorder(clock);
    const inner = countingVad();
    const vad = vadAfterFirstFrame(inner, recorder, clock);
    const first = vad.createStream();
    await recorder.start('d1', { id: null, label: null });
    clock.advance(200);
    await first;
    await recorder.stop();
    const second = vad.createStream();
    await tick();
    expect(inner.built).toBe(1);
    await recorder.start('d2', { id: null, label: null });
    clock.advance(200);
    await second;
    expect(inner.built).toBe(2);

    const failing = vadAfterFirstFrame({ createStream: () => Promise.reject(new Error('model')) }, recorder, clock);
    const r = failing.createStream();
    recorder.loseMic();
    await expect(r).rejects.toThrow('model');
  });
});
