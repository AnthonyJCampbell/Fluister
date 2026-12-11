// What the PCM worklet does, without the AudioWorklet globals (worklet.ts wraps it), so tests run the same code.
// Between dictations (no generation) each render quantum costs one check.
import { LevelMeter } from './levels';
import { FrameChunker } from './pcm';
import type { FromWorklet, ToWorklet } from './protocol';

export class PcmCore {
  /** The active dictation's generation, or null between dictations. */
  private gen: number | null = null;
  private first = false;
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
    this.frames.push(channel);
    this.levels.push(channel);
  }
}
