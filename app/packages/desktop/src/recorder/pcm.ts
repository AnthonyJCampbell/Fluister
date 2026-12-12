// Float32 → 16-bit PCM and the 100 ms framing (SPEC §4.3). Pure, so the worklet (audio thread) and the unit tests
// run the same code. Nothing here keeps audio beyond the frame being filled.

/** The recording rate: the AudioContext runs at 16 kHz (S1b: honoured), so no resampling happens here. */
export const SAMPLE_RATE = 16_000;
/** Samples per frame: 100 ms at 16 kHz. */
export const FRAME_SAMPLES = SAMPLE_RATE / 10;

/** One Float32 sample (nominally −1…1) as a 16-bit sample: clamped, asymmetric scale so ±1 maps to the extremes. */
export function toInt16(sample: number): number {
  if (!(sample === sample)) return 0; // NaN
  const s = sample < -1 ? -1 : sample > 1 ? 1 : sample;
  return s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
}

/** Converts a whole block; `out` must be at least as long as `input`. */
export function floatToInt16(input: Float32Array, out: Int16Array = new Int16Array(input.length)): Int16Array {
  for (let i = 0; i < input.length; i++) out[i] = toInt16(input[i]!);
  return out;
}

/**
 * Collects render quanta (128 samples each in an AudioWorklet) into frames of exactly `frameSamples`, in order and
 * without gaps: every sample pushed comes out exactly once, either in a full frame or in the last frame `flush()`
 * returns. `reset()` drops what is buffered (cancel).
 */
export class FrameChunker {
  private buf: Int16Array;
  private n = 0;

  constructor(
    private readonly onFrame: (frame: Int16Array) => void,
    readonly frameSamples: number = FRAME_SAMPLES,
  ) {
    if (!Number.isInteger(frameSamples) || frameSamples <= 0) throw new RangeError('frameSamples');
    this.buf = new Int16Array(frameSamples);
  }

  /** Samples waiting for the next frame. */
  get buffered(): number {
    return this.n;
  }

  push(block: Float32Array): void {
    for (let i = 0; i < block.length; i++) {
      this.buf[this.n++] = toInt16(block[i]!);
      if (this.n === this.frameSamples) this.emit();
    }
  }

  /** Sends the partial frame, if any (stop, lost microphone). */
  flush(): void {
    if (this.n > 0) this.emit();
  }

  reset(): void {
    this.n = 0;
  }

  private emit(): void {
    // A fresh buffer per frame, so the sent one can be transferred without copying.
    const frame = this.n === this.frameSamples ? this.buf : this.buf.slice(0, this.n);
    this.buf = new Int16Array(this.frameSamples);
    this.n = 0;
    this.onFrame(frame);
  }
}
