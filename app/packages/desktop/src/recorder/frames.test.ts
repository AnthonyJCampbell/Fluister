import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FRAME_SAMPLES, FrameChunker, SAMPLE_RATE, floatToInt16, toInt16 } from './pcm';

describe('Float32 → Int16', () => {
  it('maps the extremes, zero and values outside −1…1', () => {
    expect(toInt16(0)).toBe(0);
    expect(toInt16(1)).toBe(32767);
    expect(toInt16(-1)).toBe(-32768);
    expect(toInt16(2.5)).toBe(32767);
    expect(toInt16(-7)).toBe(-32768);
    expect(toInt16(Number.NaN)).toBe(0);
    expect(toInt16(0.5)).toBe(16384);
    expect(toInt16(-0.5)).toBe(-16384);
  });

  it('stays within the 16-bit range and keeps the sign for any input', () => {
    fc.assert(
      fc.property(fc.float({ noNaN: true }), (x) => {
        const v = toInt16(x);
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(-32768);
        expect(v).toBeLessThanOrEqual(32767);
        if (x > 0) expect(v).toBeGreaterThanOrEqual(0);
        if (x < 0) expect(v).toBeLessThanOrEqual(0);
      }),
    );
  });

  it('converts a block element by element', () => {
    expect([...floatToInt16(new Float32Array([0, 1, -1, 0.25]))]).toEqual([0, 32767, -32768, 8192]);
  });
});

describe('framing', () => {
  it('frames are 100 ms at 16 kHz', () => {
    expect(SAMPLE_RATE).toBe(16_000);
    expect(FRAME_SAMPLES).toBe(1600);
  });

  it('cadence: 128-sample render quanta become one 1600-sample frame per 100 ms of audio', () => {
    const frames: Int16Array[] = [];
    const c = new FrameChunker((f) => frames.push(f));
    // 10 s of audio in render quanta.
    for (let q = 0; q < (10 * SAMPLE_RATE) / 128; q++) c.push(new Float32Array(128).fill(0.1));
    expect(frames).toHaveLength(100);
    for (const f of frames) expect(f.length).toBe(1600);
    expect(c.buffered).toBe(0);
  });

  it('no gaps: every sample comes out once, in order, for any block sizes (flush sends the tail)', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 700 }), { maxLength: 40 }), (sizes) => {
        const frames: Int16Array[] = [];
        const c = new FrameChunker((f) => frames.push(f), 256);
        let next = 0;
        for (const size of sizes) {
          // Each sample carries its index, so order and completeness can be checked after conversion.
          const block = new Float32Array(size);
          for (let i = 0; i < size; i++) block[i] = (next++ % 30000) / 32767;
          c.push(block);
        }
        c.flush();
        const out = frames.flatMap((f) => [...f]);
        expect(out).toHaveLength(next);
        out.forEach((v, i) => expect(v).toBe(i % 30000));
        frames.slice(0, -1).forEach((f) => expect(f.length).toBe(256));
        expect(frames.every((f) => f.length > 0)).toBe(true);
      }),
    );
  });

  it('frames are independent buffers (a sent frame is never overwritten)', () => {
    const frames: Int16Array[] = [];
    const c = new FrameChunker((f) => frames.push(f), 4);
    c.push(new Float32Array([0.1, 0.1, 0.1, 0.1]));
    c.push(new Float32Array([-0.1, -0.1, -0.1, -0.1]));
    expect(frames[0]![0]).toBeGreaterThan(0);
    expect(frames[1]![0]).toBeLessThan(0);
    expect(frames[0]!.buffer).not.toBe(frames[1]!.buffer);
  });

  it('flush with nothing buffered sends nothing; reset drops the partial frame (cancel)', () => {
    const frames: Int16Array[] = [];
    const c = new FrameChunker((f) => frames.push(f), 10);
    c.flush();
    expect(frames).toHaveLength(0);
    c.push(new Float32Array(7));
    c.reset();
    c.flush();
    expect(frames).toHaveLength(0);
    c.push(new Float32Array(3));
    c.flush();
    expect(frames.map((f) => f.length)).toEqual([3]);
  });

  it('refuses a non-positive frame size', () => {
    expect(() => new FrameChunker(() => undefined, 0)).toThrow(RangeError);
  });
});
