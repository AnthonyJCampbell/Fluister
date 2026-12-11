// The Vad port (SPEC §3.3, §4.4.2 step 2): Silero VAD through sherpa-onnx-node. The sherpa module is passed in, so
// this file never loads a native module itself and tests can give it a fake.
//
// The port is synchronous (`push` returns the events at once), so a stream runs in the process that calls it; it
// cannot wait for another process (PR spec question). Silero is small: about 2 % of real time on one thread (S1d).
//
// S1d findings applied: exactly one 512-sample window per call (sherpa combines the decision over everything passed in
// one call); `maxSpeechDuration` far above our own 28 s rule (sherpa would otherwise split speech by itself);
// `front(false)` (Electron forbids external buffers).
import { closeSync, openSync, statSync } from 'node:fs';
import type { Vad, VadEvent, VadStream } from '@fluister/core/contracts/index';
import { PIPELINE } from '@fluister/core/settings/defaults';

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

/**
 * How long after it happens sherpa can first report a speech start: the minimum speech length plus two windows
 * (sherpa-onnx vad.cc), about 314 ms.
 */
export const DETECTION_LATENCY_MS = Math.round(
  ((VAD_SETTINGS.minSpeechDuration * SAMPLE_RATE + 2 * VAD_SETTINGS.windowSize) / SAMPLE_RATE) * 1000,
);

export interface SherpaVadOptions {
  sherpa: SherpaVadModule;
  /** Absolute path of `silero_vad.onnx`. */
  model: string;
  /**
   * A speech end is held back until a new start is seen or this much audio has followed it (default: the live pause,
   * 500 ms, plus DETECTION_LATENCY_MS). Without it, the live segmenter would see a pause of 186–500 ms as a 500 ms
   * pause before the next start could be detected, and cut where the rule of §4.4.2 does not.
   */
  holdEndMs?: number;
}

/**
 * sherpa-onnx-node 2.0.3 does not throw for a model it cannot open: it prints to stderr and returns a dead object. So
 * a missing or unreadable file is refused before sherpa sees it. The error has no path in it (rule §2.1).
 */
function assertReadable(model: string): void {
  try {
    if (!statSync(model).isFile()) throw new Error('not a file');
    closeSync(openSync(model, 'r'));
  } catch {
    throw new Error('VAD model is missing or unreadable');
  }
}

export class SherpaVad implements Vad {
  constructor(private readonly options: SherpaVadOptions) {}

  /** Rejects when the model cannot be loaded. */
  async createStream(): Promise<VadStream> {
    assertReadable(this.options.model);
    const handle = new this.options.sherpa.Vad(
      {
        sileroVad: { model: this.options.model, ...VAD_SETTINGS },
        sampleRate: SAMPLE_RATE,
        numThreads: 1,
        debug: false,
      },
      BUFFER_SECONDS,
    );
    return new SherpaVadStream(
      handle,
      VAD_SETTINGS.windowSize,
      this.options.holdEndMs ?? PIPELINE.livePauseMs + DETECTION_LATENCY_MS,
    );
  }
}

const toMs = (samples: number): number => Math.round((samples / SAMPLE_RATE) * 1000);

/**
 * Turns sherpa's finished speech segments into start/end events as the audio streams in. `speechStart` is sent as
 * soon as sherpa starts detecting speech (at the start sherpa will later report for the segment), so a live
 * segmenter never takes speech that is still going for a pause; `speechEnd` comes with the finished segment, held
 * back as `holdEndMs` describes.
 */
export class SherpaVadStream implements VadStream {
  private readonly window: Float32Array;
  private filled = 0;
  /** Samples handed to sherpa so far. */
  private fed = 0;
  /** Where the speech that is still open started (ms), or null outside speech. */
  private openAt: number | null = null;
  private lastAt = 0;
  /** A speech end not yet sent (ms). */
  private heldEnd: number | null = null;
  private disposed = false;

  constructor(
    private readonly vad: SherpaVadHandle,
    private readonly windowSize: number,
    private readonly holdEndMs: number,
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
    if (this.openAt !== null) this.end(toMs(this.fed));
    this.release(events);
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
      this.end(toMs(seg.start + seg.samples.length));
    }
    if (this.openAt === null && this.vad.isDetected()) this.start(this.detectedStartMs(), events);
    if (this.heldEnd !== null && toMs(this.fed) >= this.heldEnd + this.holdEndMs) this.release(events);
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
    this.release(events);
    const at = Math.max(atMs, this.lastAt);
    this.openAt = at;
    this.lastAt = at;
    events.push({ kind: 'speechStart', atMs: at });
  }

  /** Ends the open speech; the event waits in `heldEnd`. */
  private end(atMs: number): void {
    const at = Math.max(atMs, this.lastAt);
    this.openAt = null;
    this.lastAt = at;
    this.heldEnd = at;
  }

  private release(events: VadEvent[]): void {
    if (this.heldEnd === null) return;
    events.push({ kind: 'speechEnd', atMs: this.heldEnd });
    this.heldEnd = null;
  }
}
