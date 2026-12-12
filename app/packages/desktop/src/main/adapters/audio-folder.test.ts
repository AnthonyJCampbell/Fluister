// SLICES S11: the audio folder for the whisper-cli fallback (SPEC §2 rule 3, §3.6): a file per segment in its own
// folder, deleted in a finally on every outcome.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAudioFolder } from './audio-folder';

let audioDir: string;
let n = 0;
beforeEach(() => {
  audioDir = path.join(mkdtempSync(path.join(os.tmpdir(), 'fluister-audio-')), 'audio');
});
afterEach(() => rmSync(path.dirname(audioDir), { recursive: true, force: true }));

const folder = () => createAudioFolder({ audioDir, newId: () => `dict-${++n}` });

describe('audio folder (cli fallback)', () => {
  it('writes the bytes to <audioDir>/<id>/segment.wav and deletes the folder afterwards', async () => {
    let seen = '';
    const out = await folder().withFile(Uint8Array.from([82, 73, 70, 70]), async (file) => {
      seen = file;
      expect(path.dirname(path.dirname(file))).toBe(audioDir);
      expect(path.basename(file)).toBe('segment.wav');
      expect([...readFileSync(file)]).toEqual([82, 73, 70, 70]);
      return 'done';
    });
    expect(out).toBe('done');
    expect(existsSync(seen)).toBe(false);
    expect(readdirSync(audioDir)).toEqual([]);
  });

  it('deletes the folder when the engine run throws', async () => {
    await expect(
      folder().withFile(new Uint8Array(8), async () => {
        throw new Error('engine failed');
      }),
    ).rejects.toThrow('engine failed');
    expect(readdirSync(audioDir)).toEqual([]);
  });

  it('gives every file its own folder, also when runs overlap', async () => {
    const f = folder();
    const files: string[] = [];
    await Promise.all(
      [1, 2, 3].map((i) =>
        f.withFile(new Uint8Array([i]), async (file) => {
          files.push(file);
          await new Promise((r) => setTimeout(r, 10));
        }),
      ),
    );
    expect(new Set(files.map((x) => path.dirname(x))).size).toBe(3);
    expect(readdirSync(audioDir)).toEqual([]);
  });

  it('refuses an id that could leave the audio folder', async () => {
    for (const bad of ['..', '../x', 'a\\b', '', 'C:']) {
      const f = createAudioFolder({ audioDir, newId: () => bad });
      await expect(f.withFile(new Uint8Array(1), async () => 'x')).rejects.toThrow();
    }
  });
});
