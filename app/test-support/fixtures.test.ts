import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUDIO_DIR, clipPath, getClip, loadManifest, privateFixturesDir, requireClip } from './fixtures';

describe('fixture manifest', () => {
  const manifest = loadManifest();

  it('lists every clip from SPEC §8.3 with all fields', () => {
    expect(manifest.clips.map((c) => c.id).sort()).toEqual(
      ['en-30s', 'en-5s', 'en-70s-pauses', 'jfk', 'nl-30s', 'nl-5s', 'silence-10s'].sort(),
    );
    for (const c of manifest.clips) {
      expect(c.file).toMatch(/^[a-z0-9-]+\.wav$/);
      expect(['en', 'nl']).toContain(c.language);
      expect(c.source.length).toBeGreaterThan(0);
      expect(c.licence.length).toBeGreaterThan(0);
      expect(c.maxWer).toBeGreaterThanOrEqual(0);
      expect(c.maxWer).toBeLessThanOrEqual(1);
    }
  });

  it('marks only jfk as public', () => {
    expect(manifest.clips.filter((c) => !c.private).map((c) => c.id)).toEqual(['jfk']);
  });

  it('has jfk.wav in the repository as 16 kHz mono 16-bit PCM WAV', () => {
    const file = clipPath(getClip('jfk', manifest));
    expect(file).toBe(path.join(AUDIO_DIR, 'jfk.wav'));
    const head = readFileSync(file as string).subarray(0, 44);
    expect(head.toString('ascii', 0, 4)).toBe('RIFF');
    expect(head.toString('ascii', 8, 12)).toBe('WAVE');
    expect(head.readUInt16LE(20)).toBe(1); // PCM
    expect(head.readUInt16LE(22)).toBe(1); // mono
    expect(head.readUInt32LE(24)).toBe(16000);
    expect(head.readUInt16LE(34)).toBe(16);
  });

  it('looks for private clips outside the repository, overridable by FLUISTER_PRIVATE_FIXTURES', () => {
    expect(privateFixturesDir({ FLUISTER_PRIVATE_FIXTURES: 'D:/fx' })).toBe('D:/fx');
    expect(privateFixturesDir({})).toMatch(/[\\/]Documents[\\/]fluister-fixtures$/);
    const dir = privateFixturesDir({});
    // Outside the repository: either up and out, or on another drive (CI checks out on D:, home is on C:).
    const rel = path.relative(AUDIO_DIR, dir);
    expect(rel.startsWith('..') || path.isAbsolute(rel), rel).toBe(true);
  });

  it('skips with ENVIRONMENT-SKIPPED when a private clip is missing', () => {
    const notes: string[] = [];
    const ctx = {
      skip(note?: string) {
        notes.push(note ?? '');
        throw new Error('skipped');
      },
    };
    const saved = process.env['FLUISTER_PRIVATE_FIXTURES'];
    process.env['FLUISTER_PRIVATE_FIXTURES'] = path.join(AUDIO_DIR, 'no-such-folder');
    try {
      expect(() => requireClip(ctx, 'en-5s')).toThrow('skipped');
    } finally {
      if (saved === undefined) delete process.env['FLUISTER_PRIVATE_FIXTURES'];
      else process.env['FLUISTER_PRIVATE_FIXTURES'] = saved;
    }
    expect(notes).toEqual(["ENVIRONMENT-SKIPPED: fixture 'en-5s.wav' not found"]);
  });
});
