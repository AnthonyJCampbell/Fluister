// The Vad port (SPEC §3.3, §4.4.2 step 2): Silero VAD through sherpa-onnx-node. The sherpa module is passed in, so
// this file never loads a native module itself and tests can give it a fake.
//
// The port is synchronous (`push` returns the events at once), so a stream runs in the process that calls it; it
// cannot wait for another process (PR spec question). Silero is small: about 2 % of real time on one thread (S1d).
//
// S1d findings applied: exactly one 512-sample window per call (sherpa combines the decision over everything passed in
// one call); `maxSpeechDuration` far above our own 28 s rule (sherpa would otherwise split speech by itself);
// `front(false)` (Electron forbids external buffers).
import type { Vad, VadEvent, VadStream } from '@fluister/core/contracts/index';

const SAMPLE_RATE = 16000;

/** The part of sherpa-onnx-node's `Vad` class this file uses. */
export interface SherpaVadHandle {
  acceptWaveform(samples: Float32Array): void;
  isEmpty(): boolean;
  isDetected(): boolean;
  front(enableExternalBuffer: boolean): { start: number; samples: Float32Array };
  pop(): void;
  flush(): void;
}

export interface SherpaVadConfig {
  sileroVad: {
    model: string;
    threshold: number;
    minSilenceDuration: number;
    minSpeechDuration: number;
    windowSize: number;
    maxSpeechDuration: number;
  };
  sampleRate: number;
  numThreads: number;
  debug: boolean;
}

/** The part of the sherpa-onnx-node module this file uses. */
export interface SherpaVadModule {
  Vad: new (config: SherpaVadConfig, bufferSizeInSeconds: number) => SherpaVadHandle;
}

/** The settings S1d measured with (spikes/s1d/lib/vad.mjs). */
export const VAD_SETTINGS = Object.freeze({
  threshold: 0.5,
  /** s; the 500 ms pause of live segmentation is judged by the segmenter, not here. */
  minSilenceDuration: 0.2,
  /** s */
  minSpeechDuration: 0.25,
  /** samples per call */
  windowSize: 512,
  /** s; sherpa force-splits (threshold 0.9) beyond this. */
  maxSpeechDuration: 600,
});

/** sherpa's own buffer, in seconds. It grows when one speech region is longer. */
const BUFFER_SECONDS = 30;

export interface SherpaVadOptions {
  sherpa: SherpaVadModule;
  /** Absolute path of `silero_vad.onnx`. */
  model: string;
}

export class SherpaVad implements Vad {
  constructor(private readonly options: SherpaVadOptions) {}

  /** Rejects when the model cannot be loaded. */
  async createStream(): Promise<VadStream> {
    const handle = new this.options.sherpa.Vad(
      {
        sileroVad: { model: this.options.model, ...VAD_SETTINGS },
        sampleRate: SAMPLE_RATE,
        numThreads: 1,
        debug: false,
      },
      BUFFER_SECONDS,
    );
    return new SherpaVadStream(handle, VAD_SETTINGS.windowSize);
  }
}

const toMs = (samples: number): number => Math.round((samples / SAMPLE_RATE) * 1000);

/**
 * Turns sherpa's finished speech segments into start/end events as the audio streams in. `speechStart` is sent as
 * soon as sherpa starts detecting speech (at the start sherpa will later report for the segment), so a live
 * segmenter never takes speech that is still going for a pause; `speechEnd` comes with the finished segment.
 */
export class SherpaVadStream implements VadStream {
  private readonly window: Float32Array;
  private filled = 0;
  /** Samples handed to sherpa so far. */
  private fed = 0;
  /** Where the speech that is still open started (ms), or null outside speech. */
  private openAt: number | null = null;
  private lastAt = 0;
  private disposed = false;

  constructor(
    private readonly vad: SherpaVadHandle,
    private readonly windowSize: number,
  ) {
    this.window = new Float32Array(windowSize);
  }

  push(samples: Int16Array): VadEvent[] {
    if (this.disposed) return [];
    const events: VadEvent[] = [];
    for (let i = 0; i < samples.length; i++) {
      this.window[this.filled++] = samples[i]! / 32768;
      if (this.filled === this.windowSize) {
        this.feed(this.window);
        this.filled = 0;
        this.collect(events);
      }
    }
    return events;
  }

  flush(): VadEvent[] {
    if (this.disposed) return [];
    const events: VadEvent[] = [];
    if (this.filled > 0) {
      this.feed(this.window.slice(0, this.filled));
      this.filled = 0;
    }
    this.vad.flush();
    this.collect(events);
    // Speech sherpa dropped at the flush (shorter than its minimum) still has to end.
    if (this.openAt !== null) this.end(toMs(this.fed), events);
    return events;
  }

  dispose(): void {
    this.disposed = true;
  }

  private feed(samples: Float32Array): void {
    this.vad.acceptWaveform(samples);
    this.fed += samples.length;
  }

  private collect(events: VadEvent[]): void {
    while (!this.vad.isEmpty()) {
      const seg = this.vad.front(false);
      this.vad.pop();
      if (this.openAt === null) this.start(toMs(seg.start), events);
      this.end(toMs(seg.start + seg.samples.length), events);
    }
    if (this.openAt === null && this.vad.isDetected()) this.start(this.detectedStartMs(), events);
  }

  /**
   * Where sherpa will put the start of the segment it just began (sherpa-onnx vad.cc: the window before the one that
   * tipped it, less the minimum speech length). Only an estimate for the event's time; the end comes from the segment.
   */
  private detectedStartMs(): number {
    const minSpeech = Math.round(VAD_SETTINGS.minSpeechDuration * SAMPLE_RATE);
    return toMs(Math.max(0, this.fed - 2 * this.windowSize - minSpeech));
  }

  private start(atMs: number, events: VadEvent[]): void {
    const at = Math.max(atMs, this.lastAt);
    this.openAt = at;
    this.lastAt = at;
    events.push({ kind: 'speechStart', atMs: at });
  }

  private end(atMs: number, events: VadEvent[]): void {
    const at = Math.max(atMs, this.lastAt);
    this.openAt = null;
    this.lastAt = at;
    events.push({ kind: 'speechEnd', atMs: at });
  }
}
