// The PCM worklet (SPEC §4.3), on the audio thread. Built by Vite as its own file and loaded from app:// (never a blob
// URL, §3.7). It runs for the life of the page; the work is in worklet-core.ts. Messages: protocol.ts.
import { PROCESSOR_NAME, type ToWorklet } from './protocol';
import { PcmCore } from './worklet-core';

// AudioWorkletGlobalScope (not in the DOM lib).
declare function registerProcessor(name: string, ctor: new () => unknown): void;
/** The AudioContext's rate: 16000 normally; anything else makes the core resample (§4.3). */
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class Pcm16Processor extends AudioWorkletProcessor {
  private readonly core = new PcmCore((msg, transfer) => this.port.postMessage(msg, transfer ?? []), sampleRate);

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<ToWorklet>) => this.core.onMessage(e.data);
  }

  process(inputs: Float32Array[][]): boolean {
    this.core.process(inputs[0]?.[0]);
    return true;
  }
}

registerProcessor(PROCESSOR_NAME, Pcm16Processor);
