import { describe, expect, it } from 'vitest';
import { LEVEL_SAMPLES, LevelMeter, MAX_LEVELS_PER_SECOND, int16PeakDbfs, peakToDbfs } from './levels';
import { SAMPLE_RATE } from './pcm';

describe('peak dBFS', () => {
  it('full scale is 0, half is about −6, silence is −Infinity', () => {
    expect(peakToDbfs(1)).toBe(0);
    expect(peakToDbfs(0.5)).toBeCloseTo(-6.02, 2);
    expect(peakToDbfs(0.1)).toBeCloseTo(-20, 6);
    expect(peakToDbfs(0)).toBe(-Infinity);
    expect(peakToDbfs(Number.NaN)).toBe(-Infinity);
    expect(peakToDbfs(-0.5)).toBeCloseTo(-6.02, 2);
  });

  it('never reports above 0 dBFS', () => {
    expect(peakToDbfs(3)).toBe(0);
  });

  it('16-bit samples: −32768 is full scale', () => {
    expect(int16PeakDbfs(new Int16Array([0, -32768, 5]))).toBe(0);
    expect(int16PeakDbfs(new Int16Array([0, 3277]))).toBeCloseTo(-20, 1);
    expect(int16PeakDbfs(new Int16Array(10))).toBe(-Infinity);
    expect(int16PeakDbfs(new Int16Array(0))).toBe(-Infinity);
  });
});

describe('LevelMeter', () => {
  it('reports at most 30 levels per second of audio', () => {
    expect(LEVEL_SAMPLES * MAX_LEVELS_PER_SECOND).toBeGreaterThanOrEqual(SAMPLE_RATE);
    const levels: number[] = [];
    const m = new LevelMeter((l) => levels.push(l));
    for (let q = 0; q < (60 * SAMPLE_RATE) / 128; q++) m.push(new Float32Array(128));
    expect(levels.length).toBeLessThanOrEqual(60 * MAX_LEVELS_PER_SECOND);
    expect(levels.length).toBeGreaterThanOrEqual(60 * 29);
  });

  it('each level is the peak of its own block, then starts again', () => {
    const levels: number[] = [];
    const m = new LevelMeter((l) => levels.push(l), 4);
    m.push(new Float32Array([0.1, -0.5, 0.2, 0, 0.1, 0.1, 0.1, 0.1]));
    expect(levels).toHaveLength(2);
    expect(levels[0]).toBeCloseTo(-6.02, 2);
    expect(levels[1]).toBeCloseTo(-20, 4);
  });

  it('silence is −Infinity and clipped input stays at 0', () => {
    const levels: number[] = [];
    const m = new LevelMeter((l) => levels.push(l), 2);
    m.push(new Float32Array([0, 0, 1.7, -2]));
    expect(levels).toEqual([-Infinity, 0]);
  });

  it('blocks span render quanta, and reset drops a partial block', () => {
    const levels: number[] = [];
    const m = new LevelMeter((l) => levels.push(l), 5);
    m.push(new Float32Array([0.5, 0.5, 0.5]));
    m.push(new Float32Array([0.1, 0.1]));
    expect(levels).toHaveLength(1);
    m.push(new Float32Array([1, 1, 1]));
    m.reset();
    m.push(new Float32Array([0.1, 0.1, 0.1, 0.1, 0.1]));
    expect(levels).toHaveLength(2);
    expect(levels[1]).toBeCloseTo(-20, 4);
  });

  it('refuses a non-positive block size', () => {
    expect(() => new LevelMeter(() => undefined, -1)).toThrow(RangeError);
  });
});
