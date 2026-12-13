// The recorder adapter and the page session together (SPEC §4.3, rule §2.3), over the in-memory IPC of recorder-sim.
import { describe, expect, it } from 'vitest';
import { createSim } from '../../../../../test-support/recorder-sim';

const DEFAULT = { id: null, label: null };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('recorder: start', () => {
  it('denied by Windows privacy settings: the failed open reports mic_denied', async () => {
    const sim = createSim({ micAccess: 'denied', failOpen: { id: 'any', name: 'NotReadableError' } });
    expect(await sim.recorder.start('d1', DEFAULT)).toEqual({ ok: false, error: 'mic_denied' });
    const restricted = createSim({ micAccess: 'restricted', failOpen: { id: 'any', name: 'AbortError' } });
    expect(await restricted.recorder.start('d1', DEFAULT)).toEqual({ ok: false, error: 'mic_denied' });
  });

  it('the privacy status is not asked on the way in (it blocks main for ~50–100 ms), only after a failure', async () => {
    let asked = 0;
    const sim = createSim({
      micAccess: () => {
        asked++;
        return 'granted';
      },
    });
    expect((await sim.recorder.start('d1', DEFAULT)).ok).toBe(true);
    expect(asked).toBe(0);
    await sim.recorder.cancel();
    const failing = createSim({
      micAccess: () => {
        asked++;
        return 'granted';
      },
      failOpen: { id: 'any', name: 'NotReadableError' },
    });
    expect(await failing.recorder.start('d1', DEFAULT)).toEqual({ ok: false, error: 'mic_unavailable' });
    expect(asked).toBe(1);
  });

  it('getUserMedia refused: mic_denied; device busy: mic_unavailable; then a new start works', async () => {
    const denied = createSim({ failOpen: { id: 'any', name: 'NotAllowedError' } });
    expect(await denied.recorder.start('d1', DEFAULT)).toEqual({ ok: false, error: 'mic_denied' });
    const busy = createSim({ failOpen: { id: 'any', name: 'NotReadableError' } });
    expect(await busy.recorder.start('d1', DEFAULT)).toEqual({ ok: false, error: 'mic_unavailable' });
    const ok = createSim();
    expect((await ok.recorder.start('d2', DEFAULT)).ok).toBe(true);
  });

  it('opens the stored device by id, else by label, else the default with the fallback label', async () => {
    const devices = [
      { deviceId: 'a', label: 'Array' },
      { deviceId: 'b', label: 'Headset' },
    ];
    const byId = createSim({ devices });
    expect(await byId.recorder.start('d1', { id: 'b', label: 'Headset' })).toEqual({
      ok: true,
      value: { usedFallback: false, fallbackLabel: null },
    });
    expect(byId.opened).toEqual(['b']);

    const byLabel = createSim({ devices });
    expect((await byLabel.recorder.start('d1', { id: 'old', label: 'Headset' })).ok).toBe(true);
    expect(byLabel.opened).toEqual(['b']);

    const fallback = createSim({ devices });
    expect(await fallback.recorder.start('d1', { id: 'gone', label: 'USB' })).toEqual({
      ok: true,
      value: { usedFallback: true, fallbackLabel: 'Array' },
    });
    expect(fallback.opened).toEqual([null]);
  });

  it('nothing stored: opens the default without listing devices or a notice', async () => {
    const sim = createSim();
    expect(await sim.recorder.start('d1', DEFAULT)).toEqual({
      ok: true,
      value: { usedFallback: false, fallbackLabel: null },
    });
    expect(sim.opened).toEqual([null]);
  });

  it('a second start while recording is refused', async () => {
    const sim = createSim();
    await sim.recorder.start('d1', DEFAULT);
    expect(await sim.recorder.start('d2', DEFAULT)).toEqual({ ok: false, error: 'mic_unavailable' });
  });

  it('the page never gets ready: mic_unavailable after the start timeout', async () => {
    const sim = createSim({ noReady: true, startTimeoutMs: 50 });
    expect(await sim.recorder.start('d1', DEFAULT)).toEqual({ ok: false, error: 'mic_unavailable' });
    // and a later start works once the page is there
    sim.pageReady();
    expect((await sim.recorder.start('d2', DEFAULT)).ok).toBe(true);
  });

  it('connecting the stream throws: mic_unavailable at once and the microphone is closed', async () => {
    const sim = createSim({ failConnect: true });
    const closed: { tracksEnded: boolean }[] = [];
    sim.recorder.onMicClosed((e) => closed.push(e));
    const before = performance.now();
    expect(await sim.recorder.start('d1', DEFAULT)).toEqual({ ok: false, error: 'mic_unavailable' });
    expect(performance.now() - before).toBeLessThan(500);
    await sim.produce(0);
    expect(sim.tracks.map((t) => t.readyState)).toEqual(['ended']);
    expect(closed).toEqual([expect.objectContaining({ dictationId: 'd1', tracksEnded: true })]);
    expect(sim.session.active).toBe(null);
  });

  it('an AudioContext at 44.1 or 48 kHz records anyway: the worklet resamples, main gets 16 kHz frames (#75)', async () => {
    for (const sampleRate of [44_100, 48_000]) {
      const sim = createSim({ sampleRate });
      const frames: Int16Array[] = [];
      sim.recorder.onFrames((f) => frames.push(f));
      expect((await sim.recorder.start('d1', DEFAULT)).ok).toBe(true);
      await sim.produce(1000);
      const stopped = await sim.recorder.stop();
      expect(stopped.ok && stopped.value.durationMs).toBeCloseTo(1000, -2);
      const samples = frames.reduce((n, f) => n + f.length, 0);
      expect(Math.abs(samples - 16_000)).toBeLessThanOrEqual(1600); // ±100 ms
      expect(frames.slice(0, -1).every((f) => f.length === 1600)).toBe(true);
    }
  });

  it('an AudioContext slower than 16 kHz cannot be resampled from: mic_unavailable, no microphone opened', async () => {
    const sim = createSim({ sampleRate: 8_000 });
    expect(await sim.recorder.start('d1', DEFAULT)).toEqual({ ok: false, error: 'mic_unavailable' });
    expect(sim.tracks).toEqual([]);
  });

  it('reports the parts of the start once, at the first sample', async () => {
    const sim = createSim();
    const timings: unknown[] = [];
    sim.recorder.onTiming((t) => timings.push(t));
    await sim.recorder.start('d1', DEFAULT);
    await sim.produce(300);
    expect(timings).toHaveLength(1);
    expect(timings[0]).toMatchObject({ dictationId: 'd1', trackSampleRate: 48_000, trackChannels: 2 });
  });
});

describe('recorder: microphone lifecycle (rule §2.3)', () => {
  it('stop stops every track and reports it; no frames after stop', async () => {
    const sim = createSim();
    const closed: { tracksEnded: boolean }[] = [];
    let frames = 0;
    sim.recorder.onMicClosed((e) => closed.push(e));
    sim.recorder.onFrames(() => frames++);
    await sim.recorder.start('d1', DEFAULT);
    await sim.produce(256);
    const stopped = await sim.recorder.stop();
    expect(stopped.ok && stopped.value.durationMs).toBe(256);
    expect(sim.tracks.every((t) => t.readyState === 'ended')).toBe(true);
    expect(sim.connected()).toBe(false);
    await sim.produce(0);
    expect(closed).toEqual([expect.objectContaining({ dictationId: 'd1', tracksEnded: true })]);
    const after = frames;
    await sim.produce(300);
    expect(frames).toBe(after);
  });

  it('the partial last frame arrives before stop answers (no samples lost at the end)', async () => {
    const sim = createSim();
    let samples = 0;
    sim.recorder.onFrames((f) => (samples += f.length));
    await sim.recorder.start('d1', DEFAULT);
    await sim.produce(1040); // 10 full frames + 40 ms
    const stopped = await sim.recorder.stop();
    expect(samples).toBe(1040 * 16);
    expect(stopped).toEqual({ ok: true, value: { durationMs: 1040, peakDbfs: expect.any(Number) } });
  });

  it('cancel closes the microphone and drops the buffered partial frame', async () => {
    const sim = createSim();
    let samples = 0;
    sim.recorder.onFrames((f) => (samples += f.length));
    await sim.recorder.start('d1', DEFAULT);
    await sim.produce(150);
    await sim.recorder.cancel();
    await sim.produce(0);
    expect(samples).toBe(1600);
    expect(sim.tracks[0]!.readyState).toBe('ended');
    expect(await sim.recorder.stop()).toEqual({ ok: false, error: 'no_audio' });
  });

  it('cancel while the microphone is still opening closes it as soon as it opens', async () => {
    const sim = createSim();
    const start = sim.recorder.start('d1', DEFAULT);
    await sim.recorder.cancel();
    expect((await start).ok).toBe(false);
    await sim.produce(0);
    expect(sim.tracks.every((t) => t.readyState === 'ended')).toBe(true);
    expect(sim.connected()).toBe(false);
    expect(sim.session.active).toBe(null);
  });

  it('the page stopped while the microphone is still opening: answers at once, then closes it unconnected', async () => {
    const sim = createSim({ openDelayMs: 100 });
    const closed: { tracksEnded: boolean }[] = [];
    sim.recorder.onMicClosed((e) => closed.push(e));
    const start = sim.session.start('d1', DEFAULT);
    await sleep(20);
    const before = performance.now();
    await sim.session.stop('d1');
    expect(performance.now() - before).toBeLessThan(50);
    await start;
    await sim.produce(0);
    expect(sim.tracks.map((t) => t.readyState)).toEqual(['ended']);
    expect(sim.connected()).toBe(false);
    expect(closed).toEqual([expect.objectContaining({ dictationId: 'd1', tracksEnded: true })]);
    expect(sim.session.active).toBe(null);
  });

  it('stop before the page is ready: no start is sent and no microphone is opened', async () => {
    const sim = createSim({ noReady: true });
    const start = sim.recorder.start('d1', DEFAULT);
    const stop = sim.recorder.stop();
    sim.pageReady();
    expect(await stop).toEqual({ ok: false, error: 'no_audio' });
    expect((await start).ok).toBe(false);
    await sim.produce(0);
    expect(sim.sent.map((s) => s.channel)).not.toContain('recorder:start');
    expect(sim.tracks).toEqual([]);
    expect((await sim.recorder.start('d2', DEFAULT)).ok).toBe(true);
  });

  it('stop while the page is opening the microphone answers without the stop timeout', async () => {
    const sim = createSim({ openDelayMs: 50 });
    const start = sim.recorder.start('d1', DEFAULT);
    await sleep(10);
    const before = performance.now();
    expect(await sim.recorder.stop()).toEqual({ ok: false, error: 'no_audio' });
    expect(performance.now() - before).toBeLessThan(100);
    expect((await start).ok).toBe(false);
    await sleep(80);
    await sim.produce(0);
    expect(sim.tracks.map((t) => t.readyState)).toEqual(['ended']);
    expect(sim.connected()).toBe(false);
  });

  it('unplugged mid-recording: lost fires after the last frames, stop returns what was recorded', async () => {
    const sim = createSim();
    const events: string[] = [];
    sim.recorder.onFrames(() => events.push('frame'));
    sim.recorder.on('lost', () => events.push('lost'));
    await sim.recorder.start('d1', DEFAULT);
    await sim.produce(528);
    sim.tracks[0]!.unplug();
    await sim.produce(0);
    expect(events.at(-1)).toBe('lost');
    expect(events.filter((e) => e === 'frame')).toHaveLength(6); // 5 full + the 28 ms tail
    const stopped = await sim.recorder.stop();
    expect(stopped.ok && stopped.value.durationMs).toBe(528);
  });

  it('the page crashes mid-recording: lost fires, stop answers from what main received', async () => {
    const sim = createSim();
    let lost = 0;
    sim.recorder.on('lost', () => lost++);
    await sim.recorder.start('d1', DEFAULT);
    await sim.produce(200);
    sim.recorder.pageGone();
    expect(lost).toBe(1);
    const before = performance.now();
    const stopped = await sim.recorder.stop();
    expect(performance.now() - before).toBeLessThan(100);
    expect(stopped.ok && stopped.value.durationMs).toBe(200);
  });

  it('the page crashes while stop is waiting for it: stop answers at once', async () => {
    const sim = createSim();
    await sim.recorder.start('d1', DEFAULT);
    await sim.produce(200);
    const before = performance.now();
    const stop = sim.recorder.stop();
    sim.recorder.pageGone();
    const stopped = await stop;
    expect(performance.now() - before).toBeLessThan(100);
    expect(stopped.ok && stopped.value.durationMs).toBe(200);
  });

  it('firstFrame fires once per dictation, before any frame', async () => {
    const sim = createSim();
    const events: string[] = [];
    sim.recorder.on('firstFrame', () => events.push('first'));
    sim.recorder.onFrames(() => events.push('frame'));
    await sim.recorder.start('d1', DEFAULT);
    await sim.produce(300);
    expect(events[0]).toBe('first');
    expect(events.filter((e) => e === 'first')).toHaveLength(1);
  });
});

describe('recorder: messages main does not trust', () => {
  it('frames for another dictation and from another sender are dropped', async () => {
    const sim = createSim();
    let frames = 0;
    sim.recorder.onFrames(() => frames++);
    await sim.recorder.start('d1', DEFAULT);
    sim.ipc.deliver('recorder:frames', { dictationId: 'old', samples: new Int16Array(160) });
    sim.ipc.deliver('recorder:frames', { dictationId: 'd1', samples: new Int16Array(160) }, { stranger: true });
    sim.ipc.deliver('recorder:frames', { dictationId: 'd1', samples: new Float32Array(160) });
    sim.ipc.deliver('recorder:frames', { dictationId: 'd1', samples: new Int16Array(16_001) });
    expect(frames).toBe(0);
    sim.ipc.deliver('recorder:frames', { dictationId: 'd1', samples: new Int16Array(160) });
    expect(frames).toBe(1);
  });

  it('levels are passed through in dBFS, at most 30 per second of audio', async () => {
    const sim = createSim();
    const levels: number[] = [];
    sim.recorder.onLevel((l) => levels.push(l));
    await sim.recorder.start('d1', DEFAULT);
    await sim.produce(2000, 0.5);
    expect(levels.length).toBeLessThanOrEqual(60);
    expect(levels.length).toBeGreaterThanOrEqual(58);
    for (const l of levels) expect(l).toBeCloseTo(-6.02, 1);
  });
});

describe('recorder: devices and cues', () => {
  it('lists real inputs only', async () => {
    const sim = createSim({
      devices: [
        { deviceId: 'default', label: 'Default - Array' },
        { deviceId: 'a', label: 'Array' },
      ],
    });
    expect(await sim.recorder.listDevices()).toEqual([{ id: 'a', label: 'Array' }]);
  });

  it('playCue reaches the page once it is ready', async () => {
    const sim = createSim({ noReady: true });
    const played: string[] = [];
    sim.recorder.onCuePlayed((c) => played.push(c.name));
    sim.recorder.playCue('start');
    expect(sim.sent).toEqual([]);
    sim.pageReady();
    sim.recorder.playCue('done');
    await sim.produce(0);
    expect(played).toEqual(['done']);
  });

  it('dispose removes every listener it added', () => {
    const sim = createSim();
    sim.recorder.dispose();
    expect(sim.ipc.listeners.size).toBe(0);
  });
});
