// Recorder fake. Tests feed frames by hand (feed), or give it a Clock and turn on micFrames so it produces a
// 100 ms frame of tone on every tick while recording (the test hook's setMicFrames, §3.4).
import type { Clock, Recorder } from '../ports';
import type { Result } from '../types';

export const SAMPLES_PER_MS = 16;
const FRAME_MS = 100;

type StartResult = Result<{ usedFallback: boolean; fallbackLabel: string | null }, 'mic_denied' | 'mic_unavailable'>;

export class FakeRecorder implements Recorder {
  devices: { id: string; label: string }[] = [{ id: 'default', label: 'Fake microphone' }];
  /** What the next start() returns. */
  startResult: StartResult = { ok: true, value: { usedFallback: false, fallbackLabel: null } };
  /** With a clock: produce a frame every 100 ms while recording. */
  micFrames = true;
  /** Amplitude of generated frames (about −10 dBFS by default). */
  amplitude = 10_000;
  /** Calls, for tests. */
  readonly calls: { method: 'start' | 'stop' | 'cancel'; dictationId?: string; device?: unknown }[] = [];

  private recording = false;
  private samples = 0;
  private peak = 0;
  private sentFirst = false;
  private stopTimer: (() => void) | null = null;
  private readonly listeners = {
    firstFrame: new Set<() => void>(),
    lost: new Set<() => void>(),
    frames: new Set<(s: Int16Array) => void>(),
    level: new Set<(db: number) => void>(),
  };

  constructor(private readonly clock: Clock | null = null) {}

  get isRecording(): boolean {
    return this.recording;
  }

  async listDevices(): Promise<{ id: string; label: string }[]> {
    return this.devices.map((d) => ({ ...d }));
  }

  async start(dictationId: string, device: { id: string | null; label: string | null }): Promise<StartResult> {
    this.calls.push({ method: 'start', dictationId, device: { ...device } });
    if (this.recording) return { ok: false, error: 'mic_unavailable' };
    const result = this.startResult;
    if (!result.ok) return result;
    this.recording = true;
    this.samples = 0;
    this.peak = 0;
    this.sentFirst = false;
    this.schedule();
    return { ok: true, value: { ...result.value } };
  }

  on(event: 'firstFrame' | 'lost', cb: () => void): () => void {
    this.listeners[event].add(cb);
    return () => this.listeners[event].delete(cb);
  }

  onFrames(cb: (samples: Int16Array) => void): () => void {
    this.listeners.frames.add(cb);
    return () => this.listeners.frames.delete(cb);
  }

  onLevel(cb: (peakDbfs: number) => void): () => void {
    this.listeners.level.add(cb);
    return () => this.listeners.level.delete(cb);
  }

  async stop(): Promise<Result<{ durationMs: number; peakDbfs: number }, 'no_audio'>> {
    this.calls.push({ method: 'stop' });
    // After loseMic() the samples recorded so far are kept, so stop() still returns them.
    const had = this.samples;
    const peak = this.peak;
    this.halt();
    this.samples = 0;
    this.peak = 0;
    if (had === 0) return { ok: false, error: 'no_audio' };
    return { ok: true, value: { durationMs: had / SAMPLES_PER_MS, peakDbfs: toDbfs(peak) } };
  }

  async cancel(): Promise<void> {
    this.calls.push({ method: 'cancel' });
    this.halt();
    this.samples = 0;
    this.peak = 0;
  }

  /** Delivers one frame as the real recorder would (ignored when not recording). */
  feed(samples: Int16Array): void {
    if (!this.recording) return;
    this.samples += samples.length;
    let framePeak = 0;
    for (const s of samples) framePeak = Math.max(framePeak, Math.abs(s));
    this.peak = Math.max(this.peak, framePeak);
    if (!this.sentFirst) {
      this.sentFirst = true;
      for (const cb of [...this.listeners.firstFrame]) cb();
    }
    for (const cb of [...this.listeners.frames]) cb(samples.slice());
    for (const cb of [...this.listeners.level]) cb(toDbfs(framePeak));
  }

  /** The microphone disconnects: recording ends and `lost` fires. */
  loseMic(): void {
    if (!this.recording) return;
    this.halt();
    for (const cb of [...this.listeners.lost]) cb();
  }

  private schedule(): void {
    if (this.clock === null) return;
    this.stopTimer = this.clock.setTimeout(() => {
      this.stopTimer = null;
      if (!this.recording) return;
      if (this.micFrames) this.feed(toneFrame(FRAME_MS, this.amplitude));
      this.schedule();
    }, FRAME_MS);
  }

  private halt(): void {
    this.recording = false;
    this.stopTimer?.();
    this.stopTimer = null;
  }
}

/** A frame of `ms` milliseconds of a 440 Hz tone at the given peak amplitude. */
export function toneFrame(ms: number, amplitude: number): Int16Array {
  const out = new Int16Array(ms * SAMPLES_PER_MS);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(amplitude * Math.sin((2 * Math.PI * 440 * i) / 16_000));
  return out;
}

function toDbfs(peak: number): number {
  return peak <= 0 ? -Infinity : 20 * Math.log10(peak / 32768);
}
