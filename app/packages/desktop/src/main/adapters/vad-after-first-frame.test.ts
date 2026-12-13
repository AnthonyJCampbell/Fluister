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
    const timedOut = await p;
    expect(timedOut).not.toBe(stream);
    expect(inner.built).toBe(0); // inert: no real stream is built on the timeout
    expect(timedOut.push(new Int16Array(4))).toEqual([]);
    expect(timedOut.flush()).toEqual([]);
    expect(() => timedOut.dispose()).not.toThrow();

    const q = vad.createStream();
    recorder.loseMic();
    const lostStream = await q;
    expect(lostStream).not.toBe(stream);
    expect(inner.built).toBe(0); // inert on a lost microphone too
  });

  it('a superseded waiter settles at once with an inert stream; only the newest builds, on the first frame', async () => {
    const clock = new FakeClock(0);
    const recorder = new FakeRecorder(clock);
    const inner = countingVad();
    const vad = vadAfterFirstFrame(inner, recorder, clock);

    const old = vad.createStream();
    await recorder.start('d1', { id: null, label: null });
    await recorder.cancel();
    const fresh = vad.createStream();
    const oldStream = await old; // settled without a first frame
    expect(oldStream.push(new Int16Array(4))).toEqual([]);
    await recorder.start('d2', { id: null, label: null });
    clock.advance(200);
    await tick();
    expect(await fresh).toBe(stream);
    expect(inner.built).toBe(1);
  });

  it('a cancelled dictation whose first frame never comes builds nothing, even after the timeout', async () => {
    const clock = new FakeClock(0);
    const recorder = new FakeRecorder(clock);
    const inner = countingVad();
    const vad = vadAfterFirstFrame(inner, recorder, clock);

    const p = vad.createStream();
    await recorder.start('d1', { id: null, label: null });
    await recorder.cancel();
    clock.advance(FIRST_FRAME_WAIT_MS);
    await tick();
    await p;
    expect(inner.built).toBe(0);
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
    await recorder.stop();
    const r = failing.createStream();
    await recorder.start('d3', { id: null, label: null });
    clock.advance(200);
    await expect(r).rejects.toThrow('model');
  });
});
