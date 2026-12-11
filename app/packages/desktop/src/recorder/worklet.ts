// The PCM worklet (SPEC §4.3), on the audio thread. Built by Vite as its own file and loaded from app:// (never a blob
// URL, §3.7). It runs for the life of the page; it only converts while a dictation is active, so between dictations,
// with no microphone connected, each render quantum costs one check. Messages: protocol.ts.
import { LevelMeter } from './levels';
import { FrameChunker } from './pcm';
import { PROCESSOR_NAME, type FromWorklet, type ToWorklet } from './protocol';

// AudioWorkletGlobalScope (not in the DOM lib).
declare function registerProcessor(name: string, ctor: new () => unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class Pcm16Processor extends AudioWorkletProcessor {
  /** The active dictation's generation, or null between dictations. */
  private gen: number | null = null;
  private first = false;
  private readonly frames = new FrameChunker((pcm) => {
    if (this.gen === null) return;
    const msg: FromWorklet = { type: 'frame', gen: this.gen, pcm };
    this.port.postMessage(msg, [pcm.buffer]);
  });
  private readonly levels = new LevelMeter((db) => {
    if (this.gen === null) return;
    const msg: FromWorklet = { type: 'level', gen: this.gen, db };
    this.port.postMessage(msg);
  });

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<ToWorklet>) => {
      const m = e.data;
      if (m.type === 'begin') {
        this.frames.reset();
        this.levels.reset();
        this.gen = m.gen;
        this.first = false;
      } else if (m.type === 'end' && m.gen === this.gen) {
        if (m.flush) this.frames.flush();
        this.frames.reset();
        this.levels.reset();
        const msg: FromWorklet = { type: 'ended', gen: m.gen };
        this.port.postMessage(msg);
        this.gen = null;
      }
    };
  }

  process(inputs: Float32Array[][]): boolean {
    if (this.gen === null) return true;
    const channel = inputs[0]?.[0];
    if (channel === undefined || channel.length === 0) return true;
    if (!this.first) {
      // Told at once, not after the first full 100 ms frame: the start cue and the overlay wait for it.
      this.first = true;
      const msg: FromWorklet = { type: 'first', gen: this.gen };
      this.port.postMessage(msg);
    }
    this.frames.push(channel);
    this.levels.push(channel);
    return true;
  }
}

registerProcessor(PROCESSOR_NAME, Pcm16Processor);
