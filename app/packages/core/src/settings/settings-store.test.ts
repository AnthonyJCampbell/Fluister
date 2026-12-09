import { describe, expect, it } from 'vitest';
import { FakeClock, MemoryFileStore } from '../contracts/fakes/index';
import { bytes, text } from '../contracts/suites/index';
import { defaultSettings } from './defaults';
import fixtureV1 from './migrations/fixtures/v1.json';
import { migrate } from './migrations/index';
import { FileSettingsStore, SETTINGS_FILE } from './store';

const open = async (files: MemoryFileStore, options?: ConstructorParameters<typeof FileSettingsStore>[2]) => {
  const s = new FileSettingsStore(files, new FakeClock(4242), options);
  const info = await s.load();
  return { s, info };
};

describe('FileSettingsStore', () => {
  it('reads the version-1 fixture file unchanged', async () => {
    const files = new MemoryFileStore();
    await files.writeAtomic(SETTINGS_FILE, bytes(JSON.stringify(fixtureV1)));
    const { s, info } = await open(files);
    expect(info).toEqual({ version: 1, migrated: false, corrupt: false, newerVersion: false });
    expect(s.get().speech.language).toBe('nl');
    expect(s.get().history.limit).toBe(500);
  });

  it('writes the version and the settings, nothing else', async () => {
    const files = new MemoryFileStore();
    const { s } = await open(files);
    await s.update({ sounds: false });
    const disk = JSON.parse(text(await files.read(SETTINGS_FILE))!);
    expect(disk).toEqual({ version: 1, ...defaultSettings, sounds: false });
    expect(files.paths()).toEqual([SETTINGS_FILE]);
  });

  it('moves an unreadable file aside under a name with the time', async () => {
    const files = new MemoryFileStore();
    await files.writeAtomic(SETTINGS_FILE, bytes('garbage'));
    const { info } = await open(files);
    expect(info.corrupt).toBe(true);
    expect(files.paths()).toEqual(['settings.corrupt-4242.json']);
  });

  it.each([
    ['an array', '[]'],
    ['no version', '{"sounds":false}'],
    ['version 0', '{"version":0}'],
    ['a fractional version', '{"version":1.5}'],
    ['a file missing keys', '{"version":1}'],
    ['a file with an invalid value', JSON.stringify({ ...fixtureV1, paste: { method: 'x', restoreDelayMs: 500 } })],
  ])('treats %s as corrupt', async (_n, content) => {
    const files = new MemoryFileStore();
    await files.writeAtomic(SETTINGS_FILE, bytes(content));
    const { s, info } = await open(files);
    expect(info.corrupt).toBe(true);
    expect(s.get()).toEqual(defaultSettings);
  });

  it('treats invalid UTF-8 as corrupt', async () => {
    const files = new MemoryFileStore();
    await files.writeAtomic(SETTINGS_FILE, new Uint8Array([0xff, 0xfe, 0x7b]));
    expect((await open(files)).info.corrupt).toBe(true);
  });

  it('survives a corrupt file that cannot be moved', async () => {
    const files = new MemoryFileStore();
    await files.writeAtomic(SETTINGS_FILE, bytes('garbage'));
    files.failWrites = true; // rename rejects
    const { s, info } = await open(files);
    expect(info.corrupt).toBe(true);
    expect(s.get()).toEqual(defaultSettings);
  });

  it('leaves a newer file byte-for-byte alone, also across several updates', async () => {
    const files = new MemoryFileStore();
    const original = '{"version":7,"x":[1,2,3]}';
    await files.writeAtomic(SETTINGS_FILE, bytes(original));
    const { s, info } = await open(files);
    expect(info).toMatchObject({ version: 7, newerVersion: true, corrupt: false });
    await s.update({ sounds: false });
    await s.update({ history: { limit: 0 } });
    expect(text(await files.read(SETTINGS_FILE))).toBe(original);
    expect(files.paths()).toEqual([SETTINGS_FILE]);
  });

  describe('migrations', () => {
    const v2 = {
      version: 2,
      migrations: { 1: (old: Record<string, unknown>) => ({ ...old, sounds: !(old['sounds'] as boolean) }) },
    };

    it('migrates an older file, reports it and writes the new version', async () => {
      const files = new MemoryFileStore();
      await files.writeAtomic(SETTINGS_FILE, bytes(JSON.stringify(fixtureV1)));
      const { s, info } = await open(files, v2);
      expect(info).toEqual({ version: 1, migrated: true, corrupt: false, newerVersion: false });
      expect(s.get().sounds).toBe(true); // fixture has false, the test migration flips it
      expect(JSON.parse(text(await files.read(SETTINGS_FILE))!).version).toBe(2);
    });

    it('still loads when the migrated file cannot be written back', async () => {
      const files = new MemoryFileStore();
      await files.writeAtomic(SETTINGS_FILE, bytes(JSON.stringify(fixtureV1)));
      files.failWrites = true;
      const { info } = await open(files, v2);
      expect(info.migrated).toBe(true);
      expect(info.corrupt).toBe(false);
    });

    it('treats a missing or throwing migration as a corrupt file', async () => {
      const cases: NonNullable<ConstructorParameters<typeof FileSettingsStore>[2]>[] = [
        { version: 2, migrations: {} },
        {
          version: 2,
          migrations: {
            1: () => {
              throw new Error('bad');
            },
          },
        },
      ];
      for (const options of cases) {
        const files = new MemoryFileStore();
        await files.writeAtomic(SETTINGS_FILE, bytes(JSON.stringify(fixtureV1)));
        expect((await open(files, options)).info.corrupt).toBe(true);
      }
    });

    it('migrate() chains steps in order', () => {
      const steps = {
        1: (o: Record<string, unknown>) => ({ ...o, a: 1 }),
        2: (o: Record<string, unknown>) => ({ ...o, b: 2 }),
      };
      expect(migrate({}, 1, 3, steps)).toEqual({ a: 1, b: 2 });
      expect(migrate({ k: 1 }, 2, 2, steps)).toEqual({ k: 1 });
    });
  });

  it('applies updates in order when called without waiting', async () => {
    const { s } = await open(new MemoryFileStore());
    await Promise.all([s.update({ speech: { language: 'nl' } }), s.update({ speech: { language: 'auto' } })]);
    expect(s.get().speech.language).toBe('auto');
  });

  it('a throwing onChange listener does not fail the update or stop the others', async () => {
    const { s } = await open(new MemoryFileStore());
    let called = 0;
    s.onChange(() => {
      throw new Error('boom');
    });
    s.onChange(() => {
      called++;
    });
    const r = await s.update({ sounds: false });
    expect(r.ok).toBe(true);
    expect(called).toBe(1);
  });
});
