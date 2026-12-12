// What the PCM worklet does, without the AudioWorklet globals (worklet.ts wraps it), so tests run the same code.
// Between dictations (no generation) each render quantum costs one check.
import { LevelMeter } from './levels';
import { FrameChunker, SAMPLE_RATE } from './pcm';
import type { FromWorklet, ToWorklet } from './protocol';

/**
 * D31 (SPEC §4.3): this long of exact digital zeros on the active track means the microphone is gone (AirPods put back
 * in their case keep the track alive and feed zeros, #69). Real microphones never deliver exact zeros, even in a
 * silent room; the spec allows at most 2 s. Counted on the input before any conversion, so quiet audio that rounds to
 * zero in 16 bits still counts as audio.
 */
export const ZERO_RUN_MS = 1500;
const ZERO_RUN_SAMPLES = (ZERO_RUN_MS * SAMPLE_RATE) / 1000;

export class PcmCore {
  /** The active dictation's generation, or null between dictations. */
  private gen: number | null = null;
  private first = false;
  /** Exact zeros in a row on the input; -1 once 'zeros' has been sent for this generation. */
  private zeros = 0;
  /** Samples of the input's rate that make ZERO_RUN_MS. */
  private zeroLimit = ZERO_RUN_SAMPLES;
  private readonly frames: FrameChunker;
  private readonly levels: LevelMeter;

  /** `post` sends to the page; the frame's buffer may be transferred. */
  constructor(private readonly post: (msg: FromWorklet, transfer?: ArrayBuffer[]) => void) {
    this.frames = new FrameChunker((pcm) => {
      if (this.gen !== null) this.post({ type: 'frame', gen: this.gen, pcm }, [pcm.buffer as ArrayBuffer]);
    });
    this.levels = new LevelMeter((db) => {
      if (this.gen !== null) this.post({ type: 'level', gen: this.gen, db });
    });
  }

  onMessage(m: ToWorklet): void {
    if (m.type === 'begin') {
      this.frames.reset();
      this.levels.reset();
      this.gen = m.gen;
      this.first = false;
      this.zeros = 0;
    } else if (m.type === 'end' && m.gen === this.gen) {
      if (m.flush) this.frames.flush();
      this.frames.reset();
      this.levels.reset();
      this.gen = null;
      this.post({ type: 'ended', gen: m.gen });
    }
  }

  /** One render quantum of the (mono) input; undefined or empty when nothing is connected. */
  process(channel: Float32Array | undefined): void {
    if (this.gen === null || channel === undefined || channel.length === 0) return;
    if (!this.first) {
      // Told at once, not after the first full 100 ms frame: the start cue and the overlay wait for it.
      this.first = true;
      this.post({ type: 'first', gen: this.gen });
    }
    this.countZeros(channel);
    this.frames.push(channel);
    this.levels.push(channel);
  }

  /** The input's sample rate, when it is not 16 kHz (the zero run is measured in time). */
  setInputRate(rate: number): void {
    this.zeroLimit = Math.round((ZERO_RUN_MS * rate) / 1000);
  }

  private countZeros(channel: Float32Array): void {
    if (this.zeros < 0) return;
    let run = this.zeros;
    for (let i = 0; i < channel.length; i++) run = channel[i] === 0 ? run + 1 : 0;
    this.zeros = run;
    if (run >= this.zeroLimit && this.gen !== null) {
      this.zeros = -1;
      this.post({ type: 'zeros', gen: this.gen });
    }
  }
}
