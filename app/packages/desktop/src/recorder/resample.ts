// The fallback resampler (SPEC §4.3: "should it ever not [run at 16000], the worklet resamples to 16 kHz itself"; #75).
// Used only when the AudioContext runs above 16 kHz; at 16 kHz nothing here runs. Pure, so the worklet (audio thread)
// and the unit tests run the same code.
//
// A windowed-sinc low-pass evaluated at each output sample's exact position in the input: cutoff 7.3 kHz, Kaiser window
// for about 60 dB in the stopband from 8 kHz, so energy above 8 kHz (which would alias into the speech band) is well
// over 40 dB down. Any input rate works (44.1 kHz → 16 kHz is 160/441). Positions are kept as integers, so a
// 10-minute recording does not drift. The kernel is symmetric, so the output is not delayed against the input.
import { SAMPLE_RATE } from './pcm';

/** Middle of the transition band; the passband reaches about 6.6 kHz, the stopband starts at 8 kHz. */
const CUTOFF_HZ = 7_300;
const STOPBAND_HZ = 8_000;
/** Stopband attenuation the window is designed for (dB). */
const ATTENUATION_DB = 60;
/** Kernel table points per input sample (linear interpolation between them). */
const TABLE_RESOLUTION = 512;

function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 50; k++) {
    term *= (x / (2 * k)) * (x / (2 * k));
    sum += term;
    if (term < sum * 1e-12) break;
  }
  return sum;
}

export class Resampler {
  /** Half the kernel's width, in input samples. */
  private readonly half: number;
  /** The kernel from 0 to `half` input samples, TABLE_RESOLUTION points per sample. */
  private readonly table: Float32Array;
  /** table[j + 1] - table[j], for the interpolation. */
  private readonly slope: Float32Array;

  /** Input not yet consumed; buf[0] is input sample number `base`. */
  private buf = new Float32Array(4096);
  private base = 0;
  /** Input samples received so far (in this dictation). */
  private received = 0;
  /** Output samples produced so far. */
  private produced = 0;
  /** Position of the next output sample in the input: posInt + posRem / SAMPLE_RATE. */
  private posInt = 0;
  private posRem = 0;
  private out = new Float32Array(1024);

  /** `onOutput` gets 16 kHz samples; the array is reused, so copy what you keep. */
  constructor(
    readonly inputRate: number,
    private readonly onOutput: (samples: Float32Array) => void,
  ) {
    if (!Number.isInteger(inputRate) || inputRate <= SAMPLE_RATE) throw new RangeError('inputRate');
    const beta = 0.1102 * (ATTENUATION_DB - 8.7);
    const transition = (2 * Math.PI * 2 * (STOPBAND_HZ - CUTOFF_HZ)) / inputRate;
    const taps = Math.ceil((ATTENUATION_DB - 8) / (2.285 * transition)) + 1;
    this.half = taps / 2;
    const fc = CUTOFF_HZ / inputRate; // cycles per input sample
    const points = Math.ceil(this.half * TABLE_RESOLUTION) + 2;
    this.table = new Float32Array(points);
    const i0beta = besselI0(beta);
    for (let j = 0; j < points; j++) {
      const t = j / TABLE_RESOLUTION;
      if (t >= this.half) break; // the rest stays 0
      const x = 2 * fc * t;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const r = t / this.half;
      this.table[j] = 2 * fc * sinc * (besselI0(beta * Math.sqrt(1 - r * r)) / i0beta);
    }
    this.slope = new Float32Array(points);
    for (let j = 0; j + 1 < points; j++) this.slope[j] = this.table[j + 1]! - this.table[j]!;
  }

  push(block: Float32Array): void {
    this.append(block);
    this.produce(false);
    this.trim();
  }

  /** The rest of the output for the input received so far (stop, lost microphone), then a fresh start. */
  flush(): void {
    this.produce(true);
    this.reset();
  }

  /** Drops everything (a new dictation, cancel). */
  reset(): void {
    this.base = 0;
    this.received = 0;
    this.produced = 0;
    this.posInt = 0;
    this.posRem = 0;
  }

  private append(block: Float32Array): void {
    const used = this.received - this.base;
    if (used + block.length > this.buf.length) {
      const bigger = new Float32Array(Math.max(this.buf.length * 2, used + block.length));
      bigger.set(this.buf.subarray(0, used));
      this.buf = bigger;
    }
    this.buf.set(block, used);
    this.received += block.length;
  }

  private produce(final: boolean): void {
    // At the end, the output covers exactly the input's duration (zeros stand in past the last input sample).
    const target = final ? Math.round((this.received * SAMPLE_RATE) / this.inputRate) : Infinity;
    let n = 0;
    for (;;) {
      if (this.produced >= target) break;
      const p = this.posInt + this.posRem / SAMPLE_RATE;
      if (!final && Math.floor(p + this.half) >= this.received) break;
      if (n === this.out.length) {
        this.onOutput(this.out.subarray(0, n));
        n = 0;
      }
      this.out[n++] = this.sampleAt(p);
      this.produced++;
      this.posRem += this.inputRate;
      while (this.posRem >= SAMPLE_RATE) {
        this.posRem -= SAMPLE_RATE;
        this.posInt++;
      }
    }
    if (n > 0) this.onOutput(this.out.subarray(0, n));
  }

  /**
   * The output sample at input position p. Taps at whole input samples i, kernel offset |i − p|: on each side of p the
   * offset's fraction of a table step is the same for every tap, so it is worked out once per side.
   */
  private sampleAt(p: number): number {
    const { buf, base, received, table, slope, half } = this;
    const right = Math.ceil(p); // first tap at or after p
    const lo = Math.max(base, Math.ceil(p - half));
    const hi = Math.min(received - 1, Math.floor(p + half));
    let y = 0;
    // Right side: i = right, right + 1, …; offset t = i − p.
    if (hi >= right) {
      const k0 = (right - p) * TABLE_RESOLUTION;
      const j0 = Math.floor(k0);
      const f = k0 - j0;
      for (let i = Math.max(right, lo), j = j0 + (Math.max(right, lo) - right) * TABLE_RESOLUTION; i <= hi; i++) {
        y += buf[i - base]! * (table[j]! + f * slope[j]!);
        j += TABLE_RESOLUTION;
      }
    }
    // Left side: i = right − 1, right − 2, …; offset t = p − i.
    if (lo <= right - 1) {
      const k0 = (p - (right - 1)) * TABLE_RESOLUTION;
      const j0 = Math.floor(k0);
      const f = k0 - j0;
      for (
        let i = Math.min(right - 1, hi), j = j0 + (right - 1 - Math.min(right - 1, hi)) * TABLE_RESOLUTION;
        i >= lo;
        i--
      ) {
        y += buf[i - base]! * (table[j]! + f * slope[j]!);
        j += TABLE_RESOLUTION;
      }
    }
    return y;
  }

  /** Forgets input that no future output sample reaches. */
  private trim(): void {
    const keepFrom = Math.max(this.base, Math.floor(this.posInt - this.half) - 1);
    const drop = keepFrom - this.base;
    if (drop <= 0) return;
    this.buf.copyWithin(0, drop, this.received - this.base);
    this.base = keepFrom;
  }
}
