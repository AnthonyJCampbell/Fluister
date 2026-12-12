'use strict';
// Converts Float32 input to 16-bit PCM and posts one chunk per 100 ms of audio (sampleRate / 10 samples).
/* global sampleRate, registerProcessor, AudioWorkletProcessor */
class Pcm16 extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = Math.round(sampleRate / 10);
    this.buf = new Int16Array(this.size);
    this.n = 0;
    this.peak = 0;
    this.port.onmessage = () => this.flush();
  }

  flush() {
    if (this.n === 0) return;
    const out = this.buf.slice(0, this.n);
    this.port.postMessage({ pcm: out.buffer, peak: this.peak }, [out.buffer]);
    this.n = 0;
    this.peak = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    if (!this.started) {
      this.started = true;
      this.port.postMessage({ firstSample: true });
    }
    for (let i = 0; i < ch.length; i++) {
      const s = Math.max(-1, Math.min(1, ch[i]));
      const a = Math.abs(s);
      if (a > this.peak) this.peak = a;
      this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.n === this.size) this.flush();
    }
    return true;
  }
}
registerProcessor('pcm16', Pcm16);
