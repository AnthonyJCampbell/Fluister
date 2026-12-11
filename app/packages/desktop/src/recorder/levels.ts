// Levels (SPEC §4.3): peak dBFS for the overlay waveform and the Microphone page meter, at most 30 per second.
import { SAMPLE_RATE } from './pcm';

/** The most levels per second the recorder reports. */
export const MAX_LEVELS_PER_SECOND = 30;
/** Samples per level: rounded up, so the rate never exceeds 30 per second (534 at 16 kHz ≈ 29.96 per second). */
export const LEVEL_SAMPLES = Math.ceil(SAMPLE_RATE / MAX_LEVELS_PER_SECOND);

/** Peak of a linear amplitude (0…1) in dBFS: 0 at full scale, −Infinity for digital silence. */
export function peakToDbfs(peak: number): number {
  const p = Math.abs(peak);
  if (!(p > 0)) return -Infinity;
  return Math.min(0, 20 * Math.log10(p));
}

/** Peak dBFS of 16-bit samples (full scale = 32768). */
export function int16PeakDbfs(samples: Int16Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]!);
    if (a > peak) peak = a;
  }
  return peakToDbfs(peak / 32768);
}

/**
 * Turns a stream of Float32 samples into one peak level per `blockSamples` samples. Driven by the audio clock, not a
 * timer, so the rate is exact: 16 000 / 534 levels per second.
 */
export class LevelMeter {
  private peak = 0;
  private n = 0;

  constructor(
    private readonly onLevel: (peakDbfs: number) => void,
    readonly blockSamples: number = LEVEL_SAMPLES,
  ) {
    if (!Number.isInteger(blockSamples) || blockSamples <= 0) throw new RangeError('blockSamples');
  }

  push(block: Float32Array): void {
    for (let i = 0; i < block.length; i++) {
      const v = block[i]!;
      const a = v < 0 ? -v : v;
      if (a > this.peak) this.peak = a;
      if (++this.n === this.blockSamples) {
        this.onLevel(peakToDbfs(Math.min(1, this.peak)));
        this.peak = 0;
        this.n = 0;
      }
    }
  }

  reset(): void {
    this.peak = 0;
    this.n = 0;
  }
}
