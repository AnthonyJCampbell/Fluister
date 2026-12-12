// Contract suite: Recorder (SPEC §3.3, §4.3). The harness supplies the recorder and a way to make it receive audio:
// the fake is fed by hand; the real recorder (S14) is driven by its test microphone.
import type { Recorder } from '../ports';
import { check, checkEqual, checkError, checkOk, type SuiteApi } from './harness';

export interface RecorderHarness {
  recorder: Recorder;
  /** Makes the recorder deliver about `ms` of audio, then resolves once those frames have been delivered. */
  produce(ms: number): Promise<void>;
  /** Simulates the microphone disconnecting mid-recording (the fake: loseMic()). Omit if the harness cannot. */
  loseMic?(): Promise<void> | void;
  cleanup?(): Promise<void> | void;
}

const DEVICE = { id: null, label: null };

export function recorderSuite(t: SuiteApi, create: () => Promise<RecorderHarness> | RecorderHarness): void {
  const withRecorder = (fn: (h: RecorderHarness) => Promise<void>) => async () => {
    const h = await create();
    try {
      await fn(h);
    } finally {
      await h.recorder.cancel();
      await h.cleanup?.();
    }
  };

  t.describe('Recorder contract', () => {
    t.it(
      'lists devices with ids and labels',
      withRecorder(async (h) => {
        for (const d of await h.recorder.listDevices()) {
          checkEqual(typeof d.id, 'string', 'device id');
          checkEqual(typeof d.label, 'string', 'device label');
        }
      }),
    );

    t.it(
      'records: firstFrame once, 16 kHz frames, levels in dBFS, then stop reports the duration',
      withRecorder(async (h) => {
        let first = 0;
        const frames: Int16Array[] = [];
        const levels: number[] = [];
        const offs = [
          h.recorder.on('firstFrame', () => first++),
          h.recorder.onFrames((f) => frames.push(f)),
          h.recorder.onLevel((l) => levels.push(l)),
        ];
        checkOk(await h.recorder.start('contract-1', DEVICE), 'start()');
        await h.produce(500);
        const stopped = checkOk(await h.recorder.stop(), 'stop()');
        offs.forEach((off) => off());
        checkEqual(first, 1, 'firstFrame count');
        check(frames.length > 0, 'no frames');
        for (const f of frames) check(f instanceof Int16Array, 'frame is not Int16Array');
        const samples = frames.reduce((n, f) => n + f.length, 0);
        check(Math.abs(samples / 16 - 500) <= 150, `got ${samples / 16} ms of audio for 500 ms`);
        check(Math.abs(stopped.durationMs - samples / 16) <= 150, `durationMs ${stopped.durationMs}`);
        check(stopped.peakDbfs <= 0, `peakDbfs ${stopped.peakDbfs} above 0`);
        for (const l of levels) check(l <= 0, `level ${l} above 0 dBFS`);
      }),
    );

    t.it(
      'stop without any audio reports no_audio',
      withRecorder(async (h) => {
        checkOk(await h.recorder.start('contract-2', DEVICE), 'start()');
        checkError(await h.recorder.stop(), 'no_audio', 'stop() before any frame');
      }),
    );

    t.it(
      'cancel ends the recording and no frames arrive after it',
      withRecorder(async (h) => {
        let frames = 0;
        const off = h.recorder.onFrames(() => frames++);
        checkOk(await h.recorder.start('contract-3', DEVICE), 'start()');
        await h.recorder.cancel();
        const before = frames;
        await h.produce(200);
        off();
        checkEqual(frames, before, 'frames after cancel');
      }),
    );

    t.it(
      'unsubscribed listeners get nothing',
      withRecorder(async (h) => {
        let frames = 0;
        const off = h.recorder.onFrames(() => frames++);
        off();
        checkOk(await h.recorder.start('contract-4', DEVICE), 'start()');
        await h.produce(200);
        await h.recorder.stop();
        checkEqual(frames, 0, 'frames to an unsubscribed listener');
      }),
    );

    t.it(
      'stop after the microphone is lost returns the audio recorded so far',
      withRecorder(async (h) => {
        if (h.loseMic === undefined) return;
        checkOk(await h.recorder.start('contract-7', DEVICE), 'start()');
        await h.produce(500);
        await h.loseMic();
        const stopped = checkOk(await h.recorder.stop(), 'stop() after loseMic');
        check(Math.abs(stopped.durationMs - 500) <= 150, `durationMs ${stopped.durationMs} for 500 ms`);
      }),
    );

    t.it(
      'can record again after stop',
      withRecorder(async (h) => {
        checkOk(await h.recorder.start('contract-5', DEVICE), 'first start()');
        await h.produce(200);
        checkOk(await h.recorder.stop(), 'first stop()');
        checkOk(await h.recorder.start('contract-6', DEVICE), 'second start()');
        await h.produce(200);
        checkOk(await h.recorder.stop(), 'second stop()');
      }),
    );
  });
}
