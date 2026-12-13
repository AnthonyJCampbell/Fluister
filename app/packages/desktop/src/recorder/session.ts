// The recorder page's logic (SPEC §4.3, rule §2.3): opens the microphone per dictation, feeds the always-running worklet,
// forwards first sample, frames and levels to main, and closes the microphone on stop, cancel or loss.
// Browser APIs come in as dependencies (recorder.ts passes the real ones), so this runs in unit tests.
import { activeDevicePresent, chooseDevice, listInputs, openChosen } from './device-choice';
import { int16PeakDbfs } from './levels';
import { SAMPLE_RATE } from './pcm';
import type { FromWorklet, ToWorklet } from './protocol';

export interface TrackLike {
  readonly readyState: string;
  readonly label: string;
  stop(): void;
  getSettings(): { sampleRate?: number; channelCount?: number; deviceId?: string; groupId?: string };
  addEventListener(type: 'ended', fn: () => void): void;
}
export interface StreamLike {
  getTracks(): TrackLike[];
}

type StartResult =
  | { ok: true; value: { usedFallback: boolean; fallbackLabel: string | null } }
  | { ok: false; error: 'mic_denied' | 'mic_unavailable' };
type StopResult = { ok: true; value: { durationMs: number; peakDbfs: number } } | { ok: false; error: 'no_audio' };

/** What the page tells main (the preload's functions). */
export interface SessionBridge {
  started(dictationId: string, result: StartResult): void;
  firstFrame(dictationId: string): void;
  frames(dictationId: string, samples: Int16Array): void;
  level(dictationId: string, peakDbfs: number): void;
  lost(dictationId: string): void;
  stopped(dictationId: string, result: StopResult): void;
  timing(t: {
    dictationId: string;
    devicesMs: number;
    getUserMediaMs: number;
    graphMs: number;
    firstSampleMs: number;
    commandAt: number;
    trackSampleRate: number | null;
    trackChannels: number | null;
  }): void;
  micClosed(dictationId: string, tracksEnded: boolean, ms: number): void;
  devices(requestId: number, devices: { id: string; label: string }[]): void;
}

export interface SessionDeps {
  bridge: SessionBridge;
  /** getUserMedia for this device id, or the system default for null. */
  openMic(deviceId: string | null): Promise<StreamLike>;
  enumerate(): Promise<readonly { kind: string; deviceId: string; label: string; groupId?: string }[]>;
  /** `navigator.mediaDevices` 'devicechange': registered once (D31). */
  onDeviceChange(fn: () => void): void;
  /** Connects the stream to the worklet; returns the disconnect. */
  connect(stream: StreamLike): () => void;
  post(msg: ToWorklet): void;
  now(): number;
  setTimeout(fn: () => void, ms: number): () => void;
}

/** How long stop waits for the worklet's last partial frame before answering anyway. */
export const END_WAIT_MS = 300;

interface Active {
  id: string;
  gen: number;
  /** When the start command reached the page. */
  t0: number;
  /** Wall clock at t0. */
  commandAt: number;
  devicesMs: number;
  getUserMediaMs: number;
  graphMs: number;
  stream: StreamLike | null;
  disconnect: (() => void) | null;
  micClosed: boolean;
  cancelled: boolean;
  /** The worklet has ended this generation (after lost, stop or cancel). */
  ended: boolean;
  first: boolean;
  samples: number;
  peakDbfs: number;
}

export class RecorderSession {
  private gen = 0;
  private current: Active | null = null;

  constructor(private readonly deps: SessionDeps) {
    deps.onDeviceChange(() => void this.checkDevice());
  }

  async start(dictationId: string, device: { id: string | null; label: string | null }): Promise<void> {
    const { deps } = this;
    // A previous dictation that was never stopped (main restarted it): close its microphone first.
    if (this.current !== null) this.cancel(this.current.id);
    const t0 = deps.now();
    const a: Active = {
      id: dictationId,
      gen: ++this.gen,
      t0,
      commandAt: Date.now(),
      devicesMs: 0,
      getUserMediaMs: 0,
      graphMs: 0,
      stream: null,
      disconnect: null,
      micClosed: false,
      cancelled: false,
      ended: false,
      first: false,
      samples: 0,
      peakDbfs: -Infinity,
    };
    this.current = a;

    // Nothing stored = the system default, without listing devices (saves the enumerate on the common path).
    let choice = chooseDevice([], device);
    if (device.id !== null || device.label !== null) {
      try {
        choice = chooseDevice(listInputs(await deps.enumerate()), device);
      } catch {
        choice = { kind: 'default', fallback: true };
      }
    }
    const t1 = deps.now();
    a.devicesMs = t1 - t0;
    const opened = await openChosen(choice, (id) => deps.openMic(id));
    const t2 = deps.now();
    a.getUserMediaMs = t2 - t1;

    if (!opened.ok) {
      if (this.current === a) this.current = null;
      deps.bridge.started(dictationId, opened);
      return;
    }
    a.stream = opened.stream;
    if (a.cancelled || this.current !== a) {
      // Cancelled or stopped while the microphone was opening: close it at once.
      this.closeMic(a, t2);
      deps.bridge.started(dictationId, { ok: false, error: 'mic_unavailable' });
      return;
    }
    const track = opened.stream.getTracks()[0];
    track?.addEventListener('ended', () => this.lose(a));
    deps.post({ type: 'begin', gen: a.gen });
    try {
      a.disconnect = deps.connect(opened.stream);
    } catch {
      // The graph refused the stream: close the microphone at once (rule §2.3).
      this.cancel(dictationId);
      deps.bridge.started(dictationId, { ok: false, error: 'mic_unavailable' });
      return;
    }
    a.graphMs = deps.now() - t2;
    deps.bridge.started(dictationId, {
      ok: true,
      value: { usedFallback: opened.fallback, fallbackLabel: opened.fallback ? (track?.label ?? null) : null },
    });
  }

  async stop(dictationId: string): Promise<void> {
    const a = this.current;
    if (a === null || a.id !== dictationId) {
      this.deps.bridge.stopped(dictationId, { ok: false, error: 'no_audio' });
      return;
    }
    if (a.stream === null) {
      // The microphone is still opening: start() closes it when it arrives (rule §2.3). No `begin` went to the
      // worklet, so there is no last frame to wait for.
      a.cancelled = true;
      this.current = null;
      this.deps.bridge.stopped(dictationId, { ok: false, error: 'no_audio' });
      return;
    }
    const t = this.deps.now();
    this.closeMic(a, t);
    await this.endWorklet(a, true);
    if (this.current === a) this.current = null;
    this.deps.bridge.stopped(
      dictationId,
      a.samples === 0
        ? { ok: false, error: 'no_audio' }
        : { ok: true, value: { durationMs: (a.samples * 1000) / SAMPLE_RATE, peakDbfs: a.peakDbfs } },
    );
  }

  cancel(dictationId: string): void {
    const a = this.current;
    if (a === null || a.id !== dictationId) return;
    a.cancelled = true;
    this.current = null;
    this.closeMic(a, this.deps.now());
    if (!a.ended) {
      a.ended = true;
      this.deps.post({ type: 'end', gen: a.gen, flush: false });
    }
  }

  async listDevices(requestId: number): Promise<void> {
    let devices: { id: string; label: string }[];
    try {
      devices = listInputs(await this.deps.enumerate())
        .slice(0, 64)
        .map((d) => ({ id: d.id.slice(0, 512), label: d.label.slice(0, 512) }));
    } catch {
      devices = [];
    }
    this.deps.bridge.devices(requestId, devices);
  }

  /** Messages from the worklet. */
  onWorklet(msg: FromWorklet): void {
    const a = this.current;
    if (msg.type === 'ended') {
      this.pendingEnded.get(msg.gen)?.();
      return;
    }
    if (a === null || a.gen !== msg.gen || a.cancelled) return;
    const { bridge } = this.deps;
    if (msg.type === 'first') {
      if (a.first) return;
      a.first = true;
      bridge.firstFrame(a.id);
      const track = a.stream?.getTracks()[0];
      const settings = track?.getSettings() ?? {};
      bridge.timing({
        dictationId: a.id,
        devicesMs: a.devicesMs,
        getUserMediaMs: a.getUserMediaMs,
        graphMs: a.graphMs,
        firstSampleMs: this.deps.now() - a.t0,
        commandAt: a.commandAt,
        trackSampleRate: settings.sampleRate ?? null,
        trackChannels: settings.channelCount ?? null,
      });
    } else if (msg.type === 'zeros') {
      // D31: the track is alive but delivers exact zeros (a Bluetooth microphone put away, #69).
      this.lose(a);
    } else if (msg.type === 'frame') {
      a.samples += msg.pcm.length;
      a.peakDbfs = Math.max(a.peakDbfs, int16PeakDbfs(msg.pcm));
      bridge.frames(a.id, msg.pcm);
    } else {
      bridge.level(a.id, msg.db);
    }
  }

  /** Whether a dictation is open (for tests and the page). */
  get active(): string | null {
    return this.current?.id ?? null;
  }

  private readonly pendingEnded = new Map<number, () => void>();

  /**
   * D31: a device came or went. If the active dictation's device is no longer listed, it is lost. When the list
   * cannot tell (enumerate fails, or neither a real id nor a group to match), nothing happens: the zeros rule and the
   * track's own `ended` still catch a microphone that is gone.
   */
  private async checkDevice(): Promise<void> {
    const a = this.current;
    if (a === null || a.stream === null || a.cancelled || a.ended) return;
    const settings = a.stream.getTracks()[0]?.getSettings() ?? {};
    let list: readonly { kind: string; deviceId: string; groupId?: string }[];
    try {
      list = await this.deps.enumerate();
    } catch {
      return;
    }
    const inputs = list.filter((d) => d.kind === 'audioinput');
    if (activeDevicePresent(settings, inputs) === false) this.lose(a);
  }

  /** The microphone was unplugged or taken away: keep what was recorded, tell main, wait for its stop. */
  private lose(a: Active): void {
    if (this.current !== a || a.cancelled || a.ended) return;
    this.closeMic(a, this.deps.now());
    void this.endWorklet(a, true).then(() => {
      if (this.current === a) this.deps.bridge.lost(a.id);
    });
  }

  private closeMic(a: Active, commandAt: number): void {
    a.disconnect?.();
    a.disconnect = null;
    if (a.stream === null || a.micClosed) return;
    a.micClosed = true;
    // The stream object stays on `a` (its settings feed a late first-sample timing); its tracks are stopped.
    const tracks = a.stream.getTracks();
    for (const t of tracks) t.stop();
    this.deps.bridge.micClosed(
      a.id,
      tracks.every((t) => t.readyState === 'ended'),
      Math.max(0, this.deps.now() - commandAt),
    );
  }

  /** Ends the worklet generation; with flush the partial frame arrives first. Resolves on 'ended' or after a wait. */
  private endWorklet(a: Active, flush: boolean): Promise<void> {
    if (a.ended) return Promise.resolve();
    a.ended = true;
    return new Promise((resolve) => {
      const done = () => {
        cancelTimer();
        this.pendingEnded.delete(a.gen);
        resolve();
      };
      const cancelTimer = this.deps.setTimeout(done, END_WAIT_MS);
      this.pendingEnded.set(a.gen, done);
      this.deps.post({ type: 'end', gen: a.gen, flush });
    });
  }
}
