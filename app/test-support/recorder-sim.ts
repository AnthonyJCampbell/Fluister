// S14 test helper: the recorder adapter (main) wired to the real page session and worklet core over an in-memory IPC,
// with a fake microphone. Lets unit and contract tests drive the whole recorder path without Chromium.
import {
  createWindowRecorder,
  type MicAccess,
  type WindowRecorder,
} from '../packages/desktop/src/main/adapters/recorder';
import type { IpcEventLike, IpcMainLike } from '../packages/desktop/src/main/ipc/register';
import type { FromWorklet } from '../packages/desktop/src/recorder/protocol';
import { RecorderSession, type StreamLike, type TrackLike } from '../packages/desktop/src/recorder/session';
import { PcmCore } from '../packages/desktop/src/recorder/worklet-core';

type Listener = (event: IpcEventLike, ...args: unknown[]) => unknown;

export class SimIpc implements IpcMainLike {
  readonly listeners = new Map<string, Listener[]>();
  handle(): void {
    throw new Error('the recorder domain has no invoke channels');
  }
  removeHandler(): void {}
  on(channel: string, listener: Listener): this {
    this.listeners.set(channel, [...(this.listeners.get(channel) ?? []), listener]);
    return this;
  }
  removeAllListeners(channel: string): this {
    this.listeners.delete(channel);
    return this;
  }
  deliver(channel: string, payload: unknown, sender: unknown = OURS): void {
    for (const l of this.listeners.get(channel) ?? [])
      l({ sender, senderFrame: { url: 'app://fluister/recorder/index.html' } }, payload);
  }
}
export const OURS = { ours: true };

export class FakeTrack implements TrackLike {
  readyState: 'live' | 'ended' = 'live';
  private readonly endedListeners: (() => void)[] = [];
  constructor(
    readonly label: string,
    readonly deviceId: string | null,
    /** The device's group, as Chromium reports it in the track's settings (null: not reported). */
    readonly groupId: string | null = null,
  ) {}
  stop(): void {
    this.readyState = 'ended';
  }
  getSettings() {
    // Opened as the system default, Chromium reports the virtual id 'default' and the real device's group.
    return {
      sampleRate: 48_000,
      channelCount: 2,
      deviceId: this.deviceId ?? 'default',
      ...(this.groupId === null ? {} : { groupId: this.groupId }),
    };
  }
  addEventListener(_type: 'ended', fn: () => void): void {
    this.endedListeners.push(fn);
  }
  /** The device is unplugged: Chromium ends the track and fires `ended`. */
  unplug(): void {
    this.readyState = 'ended';
    for (const fn of this.endedListeners) fn();
  }
}

export interface SimDevice {
  deviceId: string;
  label: string;
  groupId?: string;
}

export interface SimOptions {
  devices?: SimDevice[];
  micAccess?: MicAccess | (() => MicAccess);
  /** Thrown by getUserMedia (DOMException name) for a device id, or 'any'. */
  failOpen?: { id: string | null | 'any'; name: string };
  /** getUserMedia takes this long. */
  openDelayMs?: number;
  /** Connecting the stream to the worklet throws. */
  failConnect?: boolean;
  /** The AudioContext rate the page reports with `ready`; the worklet core runs at it and produce() feeds it. */
  sampleRate?: number;
  /** The page never says ready. */
  noReady?: boolean;
  startTimeoutMs?: number;
  stopTimeoutMs?: number;
}

export interface Sim {
  recorder: WindowRecorder;
  session: RecorderSession;
  ipc: SimIpc;
  /** Tracks opened so far, newest last. */
  tracks: FakeTrack[];
  /** Ids getUserMedia was asked for (null = system default). */
  opened: (string | null)[];
  connected(): boolean;
  /**
   * Feeds `ms` of audio at the context's rate through the worklet if a microphone is connected, then lets the IPC
   * settle: a 440 Hz tone of this amplitude, or the samples a function returns for each sample index.
   */
  produce(ms: number, signal?: number | ((i: number) => number)): Promise<void>;
  /** The device list changes (plugged, unplugged): enumerate() reports the new list and `devicechange` fires. */
  changeDevices(devices: SimDevice[]): Promise<void>;
  /** Commands main sent to the page, by channel. */
  sent: { channel: string; payload: unknown }[];
  pageReady(): void;
}

const settle = () => new Promise<void>((r) => setTimeout(r, 0));

export function createSim(opts: SimOptions = {}): Sim {
  const ipc = new SimIpc();
  const tracks: FakeTrack[] = [];
  const opened: (string | null)[] = [];
  const sent: Sim['sent'] = [];
  let devices: SimDevice[] = opts.devices ?? [{ deviceId: 'mic-1', label: 'Fake microphone', groupId: 'group-1' }];
  const deviceChangeListeners: (() => void)[] = [];
  let connectedStream: StreamLike | null = null;

  const rate = opts.sampleRate ?? 16_000;
  // The worklet core at the context's rate: above 16 kHz it resamples, as in the page.
  const core = new PcmCore(
    (msg: FromWorklet) => queueMicrotask(() => session.onWorklet(msg)),
    rate > 16_000 ? rate : 16_000,
  );

  // Page → main: what the preload's functions do.
  const send = (name: string) => (payload: unknown) => queueMicrotask(() => ipc.deliver(`recorder:${name}`, payload));
  const session = new RecorderSession({
    bridge: {
      started: (dictationId, result) => send('started')({ dictationId, result }),
      firstFrame: (dictationId) => send('firstFrame')({ dictationId }),
      frames: (dictationId, samples) => send('frames')({ dictationId, samples }),
      level: (dictationId, peakDbfs) => send('level')({ dictationId, peakDbfs }),
      lost: (dictationId) => send('lost')({ dictationId }),
      stopped: (dictationId, result) => send('stopped')({ dictationId, result }),
      timing: (t) => send('timing')(t),
      micClosed: (dictationId, tracksEnded, ms) => send('micClosed')({ dictationId, tracksEnded, ms }),
      devices: (requestId, list) => send('devices')({ requestId, devices: list }),
    },
    async openMic(deviceId) {
      opened.push(deviceId);
      if (opts.openDelayMs !== undefined) await new Promise((r) => setTimeout(r, opts.openDelayMs));
      const f = opts.failOpen;
      if (f && (f.id === 'any' || f.id === deviceId)) throw Object.assign(new Error('x'), { name: f.name });
      const device = deviceId === null ? devices[0] : devices.find((d) => d.deviceId === deviceId);
      const label = device?.label ?? (deviceId === null ? 'Default' : '');
      const track = new FakeTrack(label, deviceId, device?.groupId ?? null);
      tracks.push(track);
      return { getTracks: () => [track] };
    },
    enumerate: async () => devices.map((d) => ({ kind: 'audioinput', groupId: '', ...d })),
    onDeviceChange: (fn) => deviceChangeListeners.push(fn),
    connect(stream) {
      if (opts.failConnect === true) throw new Error('connect');
      connectedStream = stream;
      return () => {
        if (connectedStream === stream) connectedStream = null;
      };
    },
    post: (msg) => queueMicrotask(() => core.onMessage(msg)),
    now: () => performance.now(),
    setTimeout(fn, ms) {
      const t = setTimeout(fn, ms);
      return () => clearTimeout(t);
    },
  });

  // The page has its listeners from `ready` on; Electron drops what is sent before.
  let ready = false;

  // Main → page: what webContents.send reaches.
  const target = {
    send(channel: string, payload: unknown) {
      sent.push({ channel, payload });
      if (!ready) return;
      const p = payload as {
        dictationId: string;
        device: { id: string | null; label: string | null };
        requestId: number;
        name: string;
      };
      queueMicrotask(() => {
        if (channel === 'recorder:start') void session.start(p.dictationId, p.device);
        else if (channel === 'recorder:stop') void session.stop(p.dictationId);
        else if (channel === 'recorder:cancel') session.cancel(p.dictationId);
        else if (channel === 'recorder:listDevices') void session.listDevices(p.requestId);
        else if (channel === 'recorder:playCue') send('cuePlayed')({ name: p.name, played: true });
      });
    },
  };

  const recorder = createWindowRecorder({
    target: () => target,
    ipc,
    isOurs: (e) => e.sender === OURS,
    micAccess: () => (typeof opts.micAccess === 'function' ? opts.micAccess() : (opts.micAccess ?? 'granted')),
    clock: {
      now: () => Date.now(),
      setTimeout(fn, ms) {
        const t = setTimeout(fn, ms);
        return () => clearTimeout(t);
      },
    },
    ...(opts.startTimeoutMs === undefined ? {} : { startTimeoutMs: opts.startTimeoutMs }),
    ...(opts.stopTimeoutMs === undefined ? {} : { stopTimeoutMs: opts.stopTimeoutMs }),
  });
  const pageReady = () => {
    ready = true;
    ipc.deliver('recorder:ready', { sampleRate: opts.sampleRate ?? 16_000, worklet: true });
  };
  if (opts.noReady !== true) pageReady();

  return {
    recorder,
    session,
    ipc,
    tracks,
    opened,
    sent,
    pageReady,
    connected: () => connectedStream !== null,
    async changeDevices(list) {
      devices = list;
      for (const fn of deviceChangeListeners) fn();
      await settle();
      await settle();
    },
    async produce(ms, signal = 0.3) {
      await settle();
      const sample =
        typeof signal === 'function' ? signal : (i: number) => signal * Math.sin((i * 2 * Math.PI * 440) / rate);
      const quanta = Math.round((ms * rate) / 1000 / 128);
      for (let q = 0; q < quanta; q++) {
        if (connectedStream === null) break;
        const block = new Float32Array(128);
        for (let i = 0; i < 128; i++) block[i] = sample(q * 128 + i);
        // The worklet reads inputs after the page's messages to it, as on the audio thread.
        await Promise.resolve();
        core.process(block);
      }
      await settle();
      await settle();
    },
  };
}
