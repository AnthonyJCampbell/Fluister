// S16: npm run make:sounds (SPEC §5.6, §8.1): four original cues, each at most 200 ms, as valid 16-bit mono WAV,
// the same bytes on every run, and the committed files are up to date.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DESKTOP_DIR } from '../test-support/paths';
// @ts-expect-error -- plain .mjs script without types
import { makeSounds } from './make-sounds.mjs';

type Files = Map<string, Buffer>;

describe('make:sounds', () => {
  it('makes start, stop, done and error as 16-bit mono WAV of at most 200 ms', async () => {
    const files = (await makeSounds()) as Files;
    expect([...files.keys()]).toEqual(['start.wav', 'stop.wav', 'done.wav', 'error.wav']);
    for (const [name, data] of files) {
      expect(data.toString('ascii', 0, 4), name).toBe('RIFF');
      expect(data.toString('ascii', 8, 12), name).toBe('WAVE');
      expect(data.readUInt16LE(22), `${name} channels`).toBe(1);
      expect(data.readUInt16LE(34), `${name} bits`).toBe(16);
      const rate = data.readUInt32LE(24);
      const ms = (data.readUInt32LE(40) / 2 / rate) * 1000;
      expect(ms, `${name} length`).toBeLessThanOrEqual(200);
      expect(ms, `${name} length`).toBeGreaterThan(50);
    }
  });

  it('is deterministic and the committed files match', async () => {
    const a = (await makeSounds()) as Files;
    const b = (await makeSounds()) as Files;
    for (const [name, data] of a) {
      expect(data.equals(b.get(name)!), name).toBe(true);
      expect(readFileSync(path.join(DESKTOP_DIR, 'assets', 'sounds', name)).equals(data), `${name} committed`).toBe(
        true,
      );
    }
  });
});
