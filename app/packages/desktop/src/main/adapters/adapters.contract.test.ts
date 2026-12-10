// The S3 contract suites against the real adapters: FileStore on a temp folder, Hasher on node:crypto, and both stores
// on top of the real FileStore (SPEC §8.2).
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FakeClock, FakeCrypto } from '@fluister/core/contracts/fakes/index';
import {
  bytes,
  fileStoreSuite,
  hasherSuite,
  historyStoreSuite,
  settingsStoreSuite,
  text,
} from '@fluister/core/contracts/suites/index';
import { FileHistoryStore, HISTORY_FILE } from '@fluister/core/history/store';
import { FailingFiles } from '@fluister/core/settings/failing-files.test';
import { FileSettingsStore, SETTINGS_FILE } from '@fluister/core/settings/store';
import { afterAll, describe, expect, it } from 'vitest';
import { NodeFileStore } from './fs';
import { NodeHasher } from './hasher';

// Real disk: every history write is an fsync'd atomic write (~50 ms), and one suite case adds 101 entries.
const t = { describe, it: (name: string, fn: () => void | Promise<void>) => it(name, fn, 30_000) };
const roots: string[] = [];
const freshRoot = async (): Promise<string> => {
  const r = await mkdtemp(path.join(tmpdir(), 'fluister-s5-'));
  roots.push(r);
  return r;
};
afterAll(async () => {
  await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
});

fileStoreSuite(t, async () => new NodeFileStore(await freshRoot()));
hasherSuite(t, () => new NodeHasher());

settingsStoreSuite(t, async () => {
  const files = new FailingFiles(new NodeFileStore(await freshRoot()));
  return {
    open: () => new FileSettingsStore(files, new FakeClock(1000)),
    plantCorrupt: () => files.inner.writeAtomic(SETTINGS_FILE, bytes('{ not json')),
    plantNewerVersion: () => files.inner.writeAtomic(SETTINGS_FILE, bytes('{"version":99,"futureKey":true}')),
    failWrites: (e) => {
      files.failWith = e;
    },
    diskSnapshot: async () => text(await files.read(SETTINGS_FILE)) ?? '<none>',
  };
});

for (const encryption of [true, false]) {
  describe(`history on disk, encryption ${encryption ? 'available' : 'unavailable'}`, () => {
    historyStoreSuite(t, async () => {
      const files = new FailingFiles(new NodeFileStore(await freshRoot()));
      const crypto = new FakeCrypto(encryption);
      return {
        open: (limit) => new FileHistoryStore(files, crypto, limit),
        failWrites: (e) => {
          files.failWith = e;
        },
      };
    });
  });
}

describe('history file on the real disk', () => {
  it('never contains a planted marker, in any file under the root (SPEC §8.4)', async () => {
    const root = await freshRoot();
    const marker = 'PLANTED-MARKER-c0ffee-Zoë';
    const s = new FileHistoryStore(new NodeFileStore(root), new FakeCrypto());
    await s.load();
    await s.add({
      id: 'a',
      time: 1,
      text: `before ${marker} after`,
      durationMs: 10,
      language: 'en',
      model: 'base-q5_1',
      outcome: 'pasted',
    });
    const names = await readdir(root);
    expect(names).toContain(HISTORY_FILE);
    for (const name of names) {
      const raw = await readFile(path.join(root, name));
      expect(raw.includes(Buffer.from(marker, 'utf8'))).toBe(false);
      expect(raw.includes(Buffer.from('PLANTED-MARKER', 'latin1'))).toBe(false);
    }
  });

  it('limit 0 leaves no history file on disk', async () => {
    const root = await freshRoot();
    const s = new FileHistoryStore(new NodeFileStore(root), new FakeCrypto());
    await s.load();
    await s.add({ id: 'a', time: 1, text: 'x', durationMs: 1, language: 'en', model: 'm', outcome: 'copied' });
    await s.setLimit(0);
    expect(await readdir(root)).toEqual([]);
  });
});

describe('NodeFileStore specifics', () => {
  it('refuses paths that leave its root', async () => {
    const fs = new NodeFileStore(await freshRoot());
    for (const p of ['../x', 'a/../../x', '/abs', 'C:/abs', 'C:\\abs']) {
      await expect(fs.writeAtomic(p, bytes('x'))).rejects.toMatchObject({ code: 'io' });
    }
    await expect(fs.writeAtomic('', bytes('x'))).rejects.toMatchObject({ code: 'io' });
  });

  it('leaves no temp file behind after a write, or after a failed one', async () => {
    const root = await freshRoot();
    const fs = new NodeFileStore(root);
    await fs.writeAtomic('a.json', bytes('1'));
    expect(await readdir(root)).toEqual(['a.json']);
    await fs.writeAtomic('dir', bytes('x')); // a file named "dir"
    await expect(fs.writeAtomic('dir/child', bytes('y'))).rejects.toMatchObject({ code: 'io' });
    expect((await readdir(root)).sort()).toEqual(['a.json', 'dir']);
  });

  it('rename of a missing file rejects with io; listing a file gives []', async () => {
    const fs = new NodeFileStore(await freshRoot());
    await expect(fs.rename('nope', 'other')).rejects.toMatchObject({ code: 'io' });
    await fs.writeAtomic('f', bytes('x'));
    expect(await fs.list('f')).toEqual([]);
  });

  it('reports free space as a number on a real volume', async () => {
    const free = await new NodeFileStore(await freshRoot()).freeSpace();
    expect(typeof free).toBe('number');
  });
});
