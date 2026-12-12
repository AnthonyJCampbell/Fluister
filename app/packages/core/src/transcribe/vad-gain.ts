// SPEC §4.4.2 step 2 (D30): the VAD hears a gain-normalised copy of the frames. Silero, as pinned, finds no speech at
// a −40 dBFS peak (S1d), and built-in microphones speak at −30 to −45 dBFS (#68). Only the VAD's input is changed:
// the engine, the pre-checks and the raw-level cut keep the original samples.
//
// How: the audio is taken in blocks of 512 samples, the VAD's own window, so holding back a partial block adds no
// delay (the VAD only judges whole windows anyway). The speech level is the `rank`-th largest block peak of the last
// `levelBlocks` blocks (about 1 s), so one click a block or two long is not the level and does not hold the gain
// down. The gain brings that level to `targetDbfs`, never below 0 dB and never above `maxGainDb` (+30 dB), and a
// block never gets so much gain that its copy clips (so a loud start after silence is not distorted either).
// A quiet room is lifted by at most `maxGainDb`; that it does not become speech is tested on the real VAD.

export interface VadGainParams {
  /** Samples per block (the VAD's window). */
  blockSize: number;
  /** Blocks the speech level looks back over, the current one included. */
  levelBlocks: number;
  /** The level is the rank-th largest block peak in that window (1 = the largest). */
  rank: number;
  /** The level is brought to this peak (dBFS). */
  targetDbfs: number;
  /** Upper limit of the gain (dB). */
  maxGainDb: number;
}

export const VAD_GAIN: Readonly<VadGainParams> = Object.freeze({
  blockSize: 512,
  levelBlocks: 31,
  rank: 4,
  targetDbfs: -6,
  maxGainDb: 30,
});

const FULL_SCALE = 32767;

export class VadGain {
  private readonly p: VadGainParams;
  private readonly peaks: number[] = [];
  private readonly block: Int16Array;
  private filled = 0;
  private maxDb = 0;
  private readonly applied: number[] = [];

  constructor(params: Partial<VadGainParams> = {}) {
    this.p = { ...VAD_GAIN, ...params };
    this.block = new Int16Array(this.p.blockSize);
  }

  /** The largest gain applied so far (dB, 0 before any block). */
  get maxGainDb(): number {
    return this.maxDb;
  }

  /** The gain applied to each block so far (dB), in order. */
  get blockGainsDb(): readonly number[] {
    return this.applied;
  }

  /** The gained copy of every whole block completed by these samples; a partial block waits for the next call. */
  push(samples: Int16Array): Int16Array {
    const whole = Math.floor((this.filled + samples.length) / this.p.blockSize);
    const out = new Int16Array(whole * this.p.blockSize);
    let o = 0;
    for (let i = 0; i < samples.length; i++) {
      this.block[this.filled++] = samples[i]!;
      if (this.filled === this.p.blockSize) {
        this.emit(this.block, out, o);
        o += this.p.blockSize;
        this.filled = 0;
      }
    }
    return out;
  }

  /** The gained copy of the partial block still held (at the end of the recording). */
  flush(): Int16Array {
    const out = new Int16Array(this.filled);
    if (this.filled > 0) this.emit(this.block.subarray(0, this.filled), out, 0);
    this.filled = 0;
    return out;
  }

  private emit(block: Int16Array, out: Int16Array, at: number): void {
    let peak = 0;
    for (let i = 0; i < block.length; i++) {
      const a = block[i]! < 0 ? -block[i]! : block[i]!;
      if (a > peak) peak = a;
    }
    this.peaks.push(peak);
    if (this.peaks.length > this.p.levelBlocks) this.peaks.shift();
    const level = rankth(this.peaks, this.p.rank);
    const want = level > 0 ? this.p.targetDbfs - 20 * Math.log10(level / FULL_SCALE) : this.p.maxGainDb;
    let db = Math.min(Math.max(want, 0), this.p.maxGainDb);
    // Never clip the copy: |sample| × factor ≤ peak × factor ≤ full scale.
    if (peak > 0) db = Math.max(0, Math.min(db, 20 * Math.log10(FULL_SCALE / peak)));
    this.applied.push(db);
    this.maxDb = Math.max(this.maxDb, db);
    if (db === 0) {
      out.set(block, at);
      return;
    }
    const factor = 10 ** (db / 20);
    for (let i = 0; i < block.length; i++) out[at + i] = Math.round(block[i]! * factor);
  }
}

/** The rank-th largest value (1 = the largest), or the smallest when there are fewer values; without sorting. */
function rankth(values: readonly number[], rank: number): number {
  const top: number[] = [];
  for (const v of values) {
    if (top.length === rank && v <= top[rank - 1]!) continue;
    let i = top.length < rank ? top.length : rank - 1;
    while (i > 0 && top[i - 1]! < v) {
      top[i] = top[i - 1]!;
      i--;
    }
    top[i] = v;
  }
  return top[top.length - 1]!;
}
