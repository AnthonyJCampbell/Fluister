// S14b (D31, SPEC §4.3, #69): the recorder emits `lost` when the active track ends, when a `devicechange` removes the
// active device, or when the active track has delivered exact digital zeros for ZERO_RUN_MS, whichever comes first.
// Quiet audio that is not exactly zero never counts. Driven through the whole recorder path (page session, worklet
// core, adapter in main) by recorder-sim.
import { describe, expect, it } from 'vitest';
import { createSim, type SimDevice } from '../../../../test-support/recorder-sim';
import { activeDevicePresent } from './device-choice';
import { ZERO_RUN_MS } from './worklet-core';

const DEFAULT = { id: null, label: null };
const BUILT_IN: SimDevice = { deviceId: 'mic-array', label: 'Microphone Array', groupId: 'g-array' };
const AIRPODS: SimDevice = { deviceId: 'airpods', label: 'AirPods', groupId: 'g-airpods' };
const USB: SimDevice = { deviceId: 'usb', label: 'USB microphone', groupId: 'g-usb' };

/** Starts a dictation and records a second of tone, counting `lost` events. */
async function recording(devices: SimDevice[], device: { id: string | null; label: string | null } = DEFAULT) {
  const sim = createSim({ devices });
  let lost = 0;
  sim.recorder.on('lost', () => lost++);
  expect((await sim.recorder.start('d1', device)).ok).toBe(true);
  await sim.produce(1000);
  return { sim, lost: () => lost };
}

/** Uniform dither with a −90 dBFS peak: never exactly zero, far below any speech. */
const DITHER_PEAK = 10 ** (-90 / 20);
const dither = () => (Math.random() * 2 - 1) * DITHER_PEAK || DITHER_PEAK;

describe('lost: devicechange (D31)', () => {
  it('a devicechange without the active device emits lost once; the microphone closes, the audio so far is kept', async () => {
    const { sim, lost } = await recording([AIRPODS, BUILT_IN]); // AirPods are the system default
    await sim.changeDevices([BUILT_IN]);
    expect(lost()).toBe(1);
    expect(sim.tracks[0]!.readyState).toBe('ended');
    await sim.changeDevices([]); // more changes after it: still once
    await sim.produce(500);
    expect(lost()).toBe(1);
    const stopped = await sim.recorder.stop();
    expect(stopped.ok && stopped.value.durationMs).toBeCloseTo(1000, -2);
  });

  it('a devicechange that keeps the active device emits nothing (another device plugged in or out)', async () => {
    const { sim, lost } = await recording([BUILT_IN, AIRPODS]);
    await sim.changeDevices([BUILT_IN, AIRPODS, USB]);
    await sim.changeDevices([BUILT_IN]);
    await sim.produce(500);
    expect(lost()).toBe(0);
    expect(sim.tracks[0]!.readyState).toBe('live');
    const stopped = await sim.recorder.stop();
    expect(stopped.ok && stopped.value.durationMs).toBeCloseTo(1500, -2);
  });

  it('a device chosen by id: lost when that id leaves the list, not when others change', async () => {
    const kept = await recording([BUILT_IN, USB], { id: 'usb', label: 'USB microphone' });
    await kept.sim.changeDevices([USB]);
    expect(kept.lost()).toBe(0);
    await kept.sim.changeDevices([BUILT_IN]);
    expect(kept.lost()).toBe(1);
  });

  it('between dictations a devicechange does nothing', async () => {
    const sim = createSim({ devices: [AIRPODS, BUILT_IN] });
    let lost = 0;
    sim.recorder.on('lost', () => lost++);
    await sim.changeDevices([BUILT_IN]);
    expect((await sim.recorder.start('d1', DEFAULT)).ok).toBe(true);
    await sim.produce(300);
    expect(lost).toBe(0);
  });

  it('activeDevicePresent: by real id; by group for the virtual default; unknown when neither can tell', () => {
    const list = [
      { deviceId: 'default', groupId: 'g-airpods' },
      { deviceId: 'communications', groupId: 'g-airpods' },
      { deviceId: 'mic-array', groupId: 'g-array' },
    ];
    expect(activeDevicePresent({ deviceId: 'mic-array', groupId: 'g-array' }, list)).toBe(true);
    expect(activeDevicePresent({ deviceId: 'usb', groupId: 'g-usb' }, list)).toBe(false);
    // The virtual entries still carry the removed device's group for a moment: they do not count.
    expect(activeDevicePresent({ deviceId: 'default', groupId: 'g-airpods' }, list)).toBe(false);
    expect(activeDevicePresent({ deviceId: 'default', groupId: 'g-array' }, list)).toBe(true);
    expect(activeDevicePresent({ deviceId: 'default' }, list)).toBeNull();
    expect(activeDevicePresent({}, list)).toBeNull();
  });
});

describe('lost: exact digital zeros (D31)', () => {
  it(`about ${ZERO_RUN_MS} ms of exact zeros emits lost once; the zeros before it are kept like any audio`, async () => {
    expect(ZERO_RUN_MS).toBeGreaterThanOrEqual(1000);
    expect(ZERO_RUN_MS).toBeLessThanOrEqual(2000); // SPEC §4.3: at most 2 s
    const { sim, lost } = await recording([AIRPODS, BUILT_IN]);
    await sim.produce(ZERO_RUN_MS - 100, () => 0);
    expect(lost()).toBe(0);
    await sim.produce(200, () => 0);
    expect(lost()).toBe(1);
    expect(sim.tracks[0]!.readyState).toBe('ended');
    expect(sim.connected()).toBe(false);
    const stopped = await sim.recorder.stop();
    expect(stopped.ok).toBe(true);
  });

  it('a long run of zeros still emits lost only once', async () => {
    const { sim, lost } = await recording([BUILT_IN]);
    await sim.produce(ZERO_RUN_MS * 3, () => 0);
    expect(lost()).toBe(1);
  });

  it('quiet audio that is not zero (dither at −90 dBFS) never emits lost', async () => {
    const { sim, lost } = await recording([BUILT_IN]);
    await sim.produce(ZERO_RUN_MS * 4, dither);
    expect(lost()).toBe(0);
    expect(sim.tracks[0]!.readyState).toBe('live');
  });

  it('runs of zeros shorter than the limit, broken by any non-zero sample, never add up', async () => {
    const { sim, lost } = await recording([BUILT_IN]);
    for (let i = 0; i < 4; i++) {
      await sim.produce(ZERO_RUN_MS - 300, () => 0);
      await sim.produce(8, (n) => (n === 0 ? DITHER_PEAK : 0)); // one non-zero sample
    }
    expect(lost()).toBe(0);
  });

  it('each dictation counts its own zeros: a new dictation starts from nothing', async () => {
    const { sim, lost } = await recording([BUILT_IN]);
    await sim.produce(ZERO_RUN_MS - 300, () => 0);
    await sim.recorder.stop();
    expect((await sim.recorder.start('d2', DEFAULT)).ok).toBe(true);
    await sim.produce(ZERO_RUN_MS - 300, () => 0);
    expect(lost()).toBe(0);
  });
});
