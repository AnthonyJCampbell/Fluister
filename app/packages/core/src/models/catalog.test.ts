import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../settings/defaults';
import { catalogProblems, modelLabel, parseCatalog } from './catalog';

const catalog: unknown = JSON.parse(readFileSync(new URL('../../../../models/catalog.json', import.meta.url), 'utf8'));
const good = {
  id: 'a',
  engine: 'whisper',
  name: 'A',
  large: false,
  files: [
    {
      name: 'a.bin',
      url: 'https://h.example/r/resolve/0123456789abcdef0123456789abcdef01234567/a.bin',
      sha256: 'a'.repeat(64),
      size: 5,
    },
  ],
};

describe('app/models/catalog.json', () => {
  it('is sound: every file has a 64-hex SHA-256, an https URL pinned to a commit and a size', () => {
    expect(catalogProblems(catalog)).toEqual([]);
  });
  it('holds the six Whisper models, Parakeet v3 int8 with four files, and the VAD model', () => {
    const entries = parseCatalog(catalog);
    const ids = entries.map((e) => e.id);
    for (const id of ['tiny-q5_1', 'base-q5_1', 'small-q5_1', 'medium-q5_0', 'large-v3-q5_0', 'large-v3-turbo-q5_0']) {
      expect(ids).toContain(id);
    }
    expect(entries.find((e) => e.engine === 'parakeet')?.files).toHaveLength(4);
    expect(entries.filter((e) => e.engine === 'vad')).toHaveLength(1);
  });
  it('never carries RTF: that lives in measured.json', () => {
    expect(JSON.stringify(catalog)).not.toMatch(/rtf/i);
  });
  it('contains the default model from defaults.ts', () => {
    expect(parseCatalog(catalog).map((e) => e.id)).toContain(defaultSettings.speech.model);
  });
});

describe('catalogProblems', () => {
  it('accepts a good entry', () => {
    expect(catalogProblems([good])).toEqual([]);
  });
  it.each([
    ['empty hash', { sha256: '' }],
    ['upper-case hash', { sha256: 'A'.repeat(64) }],
    ['short hash', { sha256: 'a'.repeat(63) }],
    ['http url', { url: 'http://h.example/a.bin' }],
    ['unpinned url', { url: 'https://h.example/r/resolve/main/a.bin' }],
    ['branch url (master)', { url: 'https://h.example/r/resolve/master/a.bin' }],
    ['tag url (v1)', { url: 'https://h.example/r/resolve/v1/a.bin' }],
    ['path in name', { name: '../a.bin' }],
    ['zero size', { size: 0 }],
  ])('rejects %s', (_label, patch) => {
    const entry = { ...good, files: [{ ...good.files[0], ...patch }] };
    expect(catalogProblems([entry]).length).toBeGreaterThan(0);
    expect(() => parseCatalog([entry])).toThrow(/invalid/);
  });
  it('rejects duplicate ids, bad engines, empty files and non-lists', () => {
    expect(catalogProblems([good, good])).toContain('a: duplicate id');
    expect(catalogProblems([{ ...good, engine: 'x' }])).toContain('a: bad engine');
    expect(catalogProblems({})).toEqual(['catalogue is not a list']);
    expect(catalogProblems([{ ...good, files: [] }])).toContain('a: no files');
  });
});

describe('modelLabel', () => {
  const measured = { slow: { rtf: 0.9 }, fast: { rtf: 0.2 }, edge: { rtf: 0.5 } };
  it('marks the default as recommended, RTF above 0.5 as slow, else nothing', () => {
    expect(modelLabel('fast', 'fast', measured)).toBe('recommended');
    expect(modelLabel('slow', 'fast', measured)).toBe('slow');
    expect(modelLabel('edge', 'fast', measured)).toBeNull();
    expect(modelLabel('unmeasured', 'fast', measured)).toBeNull();
  });
});
