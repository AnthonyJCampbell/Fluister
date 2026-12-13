// The Recorder port (SPEC §3.3, §4.3) over the hidden recorder window. Main keeps no audio here: frames go straight to
// the onFrames listeners (S16 passes them to the transcriber, which holds the current dictation only, rule §2.3);
// this adapter only counts samples and the peak for stop()'s answer.
// Electron-free: the window's event target, its ipc and the microphone access check are injected (recorder-window.ts
// passes the real ones), so the adapter runs in unit and contract tests.
import type { Clock, Recorder, Vad, VadStream } from '@fluister/core/contracts/ports';
import type { Result } from '@fluister/core/contracts/types';
import type { z } from 'zod';
import { int16PeakDbfs } from '../../recorder/levels';
import { SAMPLE_RATE } from '../../recorder/pcm';
import { recorderChannels, type cueName } from '../../shared/ipc/recorder';
import { registerRecorderIpc } from '../ipc/recorder';
import { emit, type EventTarget, type IpcMainLike, type IpcRefused, type SenderCheck } from '../ipc/register';

export type CueName = z.infer<typeof cueName>;
type StartResult = Result<{ usedFallback: boolean; fallbackLabel: string | null }, 'mic_denied' | 'mic_unavailable'>;
type StopResult = Result<{ durationMs: number; peakDbfs: number }, 'no_audio'>;

/** `systemPreferences.getMediaAccessStatus('microphone')` (§4.3). */
export type MicAccess = 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown';

export interface MicTiming {
  dictationId: string;
  devicesMs: number;
  getUserMediaMs: number;
  graphMs: number;
  firstSampleMs: number;
  /** Epoch ms when the start command reached the page. */
  commandAt: number;
  trackSampleRate: number | null;
  trackChannels: number | null;
}

export interface WindowRecorderDeps {
  /** The recorder page's webContents, or null while it is gone (crashed, reloading). */
  target(): EventTarget | null;
  /** The window's own ipc (webContents.ipc), so only the recorder page can talk to this adapter. */
  ipc: IpcMainLike;
  isOurs: SenderCheck;
  micAccess(): MicAccess;
  clock: Clock;
  onRefused?(err: IpcRefused): void;
  /** How long start waits for the page to be ready and the microphone to open. */
  startTimeoutMs?: number;
  /** How long stop waits for the page's last frame. */
  stopTimeoutMs?: number;
}

export interface WindowRecorder extends Recorder {
  /** §5.6: plays a cue in the recorder window (S16 decides when, and checks the `sounds` setting). */
  playCue(name: CueName): void;
  /** The parts of each microphone start (§4.3; for the manual check and the e2e test). */
  onTiming(cb: (t: MicTiming) => void): () => void;
  /** Every time a dictation's microphone tracks stop (rule §2.3). */
  onMicClosed(cb: (e: { dictationId: string; tracksEnded: boolean; ms: number }) => void): () => void;
  onCuePlayed(cb: (e: { name: CueName; played: boolean }) => void): () => void;
  /** The recorder page's AudioContext state as it last reported it; null before it has (§4.3, S14b). */
  audioState(): 'running' | 'suspended' | 'closed' | null;
  /** Resolves once the page has its AudioContext running. */
  whenReady(): Promise<{ sampleRate: number; worklet: boolean }>;
  /** The page reloaded (crash recovery): wait for its ready again. */
  pageGone(): void;
  dispose(): void;
}

export const START_TIMEOUT_MS = 5_000;
export const STOP_TIMEOUT_MS = 2_000;
const LIST_TIMEOUT_MS = 2_000;

interface Active {
  id: string;
  samples: number;
  peakDbfs: number;
  /** The start command has gone to the page. */
  sent: boolean;
  /** stop() is running: it, not a failing start(), ends this dictation. */
  stopping: boolean;
  /** Settles a pending start(). */
  settleStart: ((r: StartResult) => void) | null;
  settleStop: (() => void) | null;
}

function listeners<T extends unknown[]>() {
  const set = new Set<(...args: T) => void>();
  return {
    add(cb: (...args: T) => void): () => void {
      set.add(cb);
      return () => set.delete(cb);
    },
    fire(...args: T): void {
      for (const cb of [...set]) cb(...args);
    },
  };
}

export function createWindowRecorder(deps: WindowRecorderDeps): WindowRecorder {
  const { clock } = deps;
  const startTimeoutMs = deps.startTimeoutMs ?? START_TIMEOUT_MS;
  const stopTimeoutMs = deps.stopTimeoutMs ?? STOP_TIMEOUT_MS;

  const first = listeners<[]>();
  const lost = listeners<[]>();
  const frames = listeners<[Int16Array]>();
  const levels = listeners<[number]>();
  const timings = listeners<[MicTiming]>();
  const closed = listeners<[{ dictationId: string; tracksEnded: boolean; ms: number }]>();
  const cues = listeners<[{ name: CueName; played: boolean }]>();

  let readyInfo: { sampleRate: number; worklet: boolean } | null = null;
  let audio: 'running' | 'suspended' | 'closed' | null = null;
  let readyWaiters: ((info: { sampleRate: number; worklet: boolean }) => void)[] = [];
  let active: Active | null = null;
  let requestId = 0;
  const deviceRequests = new Map<number, (d: { id: string; label: string }[]) => void>();

  const send = <K extends 'start' | 'stop' | 'cancel' | 'listDevices' | 'playCue'>(
    key: K,
    payload: z.input<(typeof recorderChannels)[K]['payload']>,
  ): boolean => {
    const target = deps.target();
    return target !== null && emit(target, recorderChannels[key] as never, payload as never);
  };

  const isCurrent = (id: string) => active !== null && active.id === id;

  const registration = registerRecorderIpc(
    deps.ipc,
    deps.isOurs,
    {
      ready(p) {
        readyInfo = p;
        const waiters = readyWaiters;
        readyWaiters = [];
        for (const w of waiters) w(p);
      },
      started(p) {
        if (!isCurrent(p.dictationId)) return;
        active!.settleStart?.(p.result);
      },
      firstFrame(p) {
        if (isCurrent(p.dictationId)) first.fire();
      },
      frames(p) {
        if (!isCurrent(p.dictationId)) return;
        active!.samples += p.samples.length;
        active!.peakDbfs = Math.max(active!.peakDbfs, int16PeakDbfs(p.samples));
        frames.fire(p.samples);
      },
      level(p) {
        if (isCurrent(p.dictationId)) levels.fire(p.peakDbfs);
      },
      lost(p) {
        if (isCurrent(p.dictationId)) lost.fire();
      },
      stopped(p) {
        if (isCurrent(p.dictationId)) active!.settleStop?.();
      },
      devices(p) {
        deviceRequests.get(p.requestId)?.(p.devices);
      },
      timing(p) {
        timings.fire(p);
      },
      micClosed(p) {
        closed.fire(p);
      },
      cuePlayed(p) {
        cues.fire(p);
      },
      audioState(p) {
        audio = p.state;
      },
    },
    deps.onRefused,
  );

  /** Waits for `ready`, at most `ms`; null on timeout. */
  function waitReady(ms: number): Promise<{ sampleRate: number; worklet: boolean } | null> {
    if (readyInfo !== null) return Promise.resolve(readyInfo);
    return new Promise((resolve) => {
      const waiter = (info: { sampleRate: number; worklet: boolean }) => {
        cancelTimer();
        resolve(info);
      };
      const cancelTimer = clock.setTimeout(() => {
        readyWaiters = readyWaiters.filter((w) => w !== waiter);
        resolve(null);
      }, ms);
      readyWaiters.push(waiter);
    });
  }

  return {
    async listDevices() {
      if ((await waitReady(LIST_TIMEOUT_MS)) === null) return [];
      const id = ++requestId;
      return new Promise((resolve) => {
        const done = (devices: { id: string; label: string }[]) => {
          cancelTimer();
          deviceRequests.delete(id);
          resolve(devices.map((d) => ({ ...d })));
        };
        const cancelTimer = clock.setTimeout(() => done([]), LIST_TIMEOUT_MS);
        deviceRequests.set(id, done);
        if (!send('listDevices', { requestId: id })) done([]);
      });
    },

    async start(dictationId, device) {
      if (active !== null) return { ok: false, error: 'mic_unavailable' };
      const a: Active = {
        id: dictationId,
        samples: 0,
        peakDbfs: -Infinity,
        sent: false,
        stopping: false,
        settleStart: null,
        settleStop: null,
      };
      active = a;
      const startedAt = clock.now();
      const info = await waitReady(startTimeoutMs);
      // Cancelled or stopped while waiting: the page is never told to open the microphone (rule §2.3).
      if (active !== a) return { ok: false, error: 'mic_unavailable' };
      // Above 16 kHz the worklet resamples to 16 kHz itself (§4.3, #75); a slower context cannot be recorded.
      if (info === null || !info.worklet || info.sampleRate < SAMPLE_RATE) {
        active = null;
        return { ok: false, error: 'mic_unavailable' };
      }
      const result = await new Promise<StartResult>((resolve) => {
        const left = Math.max(0, startTimeoutMs - (clock.now() - startedAt));
        const cancelTimer = clock.setTimeout(() => {
          a.settleStart = null;
          send('cancel', { dictationId });
          resolve({ ok: false, error: 'mic_unavailable' });
        }, left);
        a.settleStart = (r) => {
          cancelTimer();
          a.settleStart = null;
          resolve(r);
        };
        a.sent = true;
        if (!send('start', { dictationId, device: { id: device.id, label: device.label } })) {
          a.settleStart({ ok: false, error: 'mic_unavailable' });
        }
      });
      if (result.ok) return result;
      // stop() ended this start: `active` stays until the page has answered the stop.
      if (a.stopping) return result;
      if (active === a) active = null;
      // §4.3: the Windows privacy switch decides denied. Asked only after a failure: the call blocks main for
      // 55–100 ms on the demo laptop, which on the way in would delay every microphone start by that much.
      const access = deps.micAccess();
      return access === 'denied' || access === 'restricted' ? { ok: false, error: 'mic_denied' } : result;
    },

    on(event, cb) {
      return event === 'firstFrame' ? first.add(cb) : lost.add(cb);
    },
    onFrames: (cb) => frames.add(cb),
    onLevel: (cb) => levels.add(cb),

    async stop(): Promise<StopResult> {
      const a = active;
      if (a === null) return { ok: false, error: 'no_audio' };
      if (!a.sent) {
        // The page has not been told to start: nothing to stop, and start() sends nothing.
        active = null;
        return { ok: false, error: 'no_audio' };
      }
      // A start still opening the microphone ends as unavailable; its dictation stops here.
      a.stopping = true;
      a.settleStart?.({ ok: false, error: 'mic_unavailable' });
      await new Promise<void>((resolve) => {
        const cancelTimer = clock.setTimeout(() => {
          a.settleStop = null;
          resolve();
        }, stopTimeoutMs);
        a.settleStop = () => {
          cancelTimer();
          a.settleStop = null;
          resolve();
        };
        // A page that is gone (no `ready` since) cannot answer.
        if (readyInfo === null || !send('stop', { dictationId: a.id })) a.settleStop();
      });
      if (active === a) active = null;
      if (a.samples === 0) return { ok: false, error: 'no_audio' };
      return { ok: true, value: { durationMs: (a.samples * 1000) / 16_000, peakDbfs: a.peakDbfs } };
    },

    async cancel() {
      const a = active;
      if (a === null) return;
      active = null;
      send('cancel', { dictationId: a.id });
      a.settleStart?.({ ok: false, error: 'mic_unavailable' });
      a.settleStop?.();
    },

    playCue(name) {
      if (readyInfo !== null) send('playCue', { name });
    },
    onTiming: (cb) => timings.add(cb),
    onMicClosed: (cb) => closed.add(cb),
    onCuePlayed: (cb) => cues.add(cb),
    audioState: () => audio,
    whenReady: () =>
      readyInfo !== null ? Promise.resolve(readyInfo) : new Promise((resolve) => readyWaiters.push(resolve)),
    pageGone() {
      readyInfo = null;
      audio = null;
      // The page's microphone went with it; the dictation is over.
      if (active !== null) {
        const a = active;
        lost.fire();
        a.settleStart?.({ ok: false, error: 'mic_unavailable' });
        a.settleStop?.();
      }
    },
    dispose() {
      registration.dispose();
      active = null;
    },
  };
}

// S14b (#72): part of the app's recorder wiring. The state machine calls transcriber.begin() (which asks the VAD for a
// stream) just before recorder.start(), and building a Silero stream is synchronous native work in main: 55–100 ms
// per dictation on the demo laptop, about 600 ms for the first in a process. Main could not pass the start command to
// the recorder page, nor take the page's first frame, until it was done. This wrapper builds each stream only once
// the recorder has delivered its first frame (or lost the microphone, or after FIRST_FRAME_WAIT_MS), after the
// first-frame listeners have run, so the start cue and the overlay go out first. Frames that arrive meanwhile wait in
// the pipeline's buffer, which feeds them to the VAD as soon as the stream exists (§4.4.2).
/** The state machine's first-frame timer (§4.1): after it, the dictation is over anyway. */
export const FIRST_FRAME_WAIT_MS = 2_000;

// A real stream is built only on the first frame. A stream that is superseded (a newer createStream while this one still
// waits), or that ends on a lost microphone or the timeout, resolves with an inert stream instead: the dictation cannot
// reach finish() then (it cancels or ends as no_audio), and the pipeline disposes a stream whose session is gone.
function inertStream(): VadStream {
  return { push: () => [], flush: () => [], dispose: () => undefined };
}

export function vadAfterFirstFrame(vad: Vad, recorder: Pick<Recorder, 'on'>, clock: Clock): Vad {
  let pending: (() => void) | null = null;
  return {
    createStream(): Promise<VadStream> {
      // An older waiter is still pending: settle it at once with an inert stream.
      pending?.();
      return new Promise<VadStream>((resolve, reject) => {
        let waiting = true;
        const settle = (build: boolean): void => {
          if (!waiting) return;
          waiting = false;
          if (pending === supersede) pending = null;
          offFirst();
          offLost();
          cancelTimer();
          if (!build) {
            resolve(inertStream());
            return;
          }
          // After the current listener loop: the first-frame listeners (start cue, overlay) run before the VAD set-up.
          queueMicrotask(() => vad.createStream().then(resolve, reject));
        };
        const supersede = (): void => settle(false);
        pending = supersede;
        const offFirst = recorder.on('firstFrame', () => settle(true));
        const offLost = recorder.on('lost', () => settle(false));
        const cancelTimer = clock.setTimeout(() => settle(false), FIRST_FRAME_WAIT_MS);
      });
    },
  };
}
