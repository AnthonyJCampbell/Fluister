import { describe, expect, it } from 'vitest';
import { FakeCrypto, MemoryFileStore } from '../contracts/fakes/index';
import { historyEntry } from '../contracts/suites/index';
import { FailingFiles } from '../settings/failing-files.test';
import { FileHistoryStore, HISTORY_FILE } from './store';

const MARKER = 'PLANTED-MARKER-7f3a9';

describe('FileHistoryStore', () => {
  it('never writes the text of an entry to disk in the clear', async () => {
    const files = new MemoryFileStore();
    const s = new FileHistoryStore(files, new FakeCrypto());
    await s.load();
    await s.add(historyEntry(1, `hello ${MARKER} world`));
    const bytes = await files.read(HISTORY_FILE);
    expect(bytes).not.toBeNull();
    expect(Buffer.from(bytes!).toString('latin1')).not.toContain(MARKER);
    expect(Buffer.from(bytes!).toString('utf8')).not.toContain(MARKER);
    for (const p of files.paths()) {
      expect(Buffer.from((await files.read(p))!).toString('utf8')).not.toContain(MARKER);
    }
  });

  it('writes no file at all without encryption, and keeps entries in memory', async () => {
    const files = new MemoryFileStore();
    const s = new FileHistoryStore(files, new FakeCrypto(false));
    await s.load();
    expect(s.available()).toBe(false);
    await s.add(historyEntry(1, MARKER));
    expect(s.list()).toHaveLength(1);
    expect(files.paths()).toEqual([]);
  });

  it('switching to limit 0 deletes the file; loading with limit 0 deletes a leftover', async () => {
    const files = new MemoryFileStore();
    const s = new FileHistoryStore(files, new FakeCrypto());
    await s.load();
    await s.add(historyEntry(1));
    expect(files.paths()).toEqual([HISTORY_FILE]);
    await s.setLimit(0);
    expect(files.paths()).toEqual([]);
    await files.writeAtomic(HISTORY_FILE, new Uint8Array([1]));
    await new FileHistoryStore(files, new FakeCrypto(), 0).load();
    expect(files.paths()).toEqual([]);
  });

  it('trims to a lower limit and writes the trimmed list', async () => {
    const files = new MemoryFileStore();
    const s = new FileHistoryStore(files, new FakeCrypto(), 500);
    await s.load();
    for (let n = 1; n <= 150; n++) await s.add(historyEntry(n));
    await s.setLimit(100);
    expect(s.list()).toHaveLength(100);
    const again = new FileHistoryStore(files, new FakeCrypto(), 100);
    await again.load();
    expect(again.list()).toHaveLength(100);
    expect(again.list()[0]!.id).toBe('id-150');
  });

  it('starts empty when the file cannot be decrypted or parsed, and recovers on the next write', async () => {
    const files = new MemoryFileStore();
    await files.writeAtomic(HISTORY_FILE, new Uint8Array([9, 9, 9]));
    const s = new FileHistoryStore(files, new FakeCrypto());
    await s.load();
    expect(s.list()).toEqual([]);
    await s.add(historyEntry(1));
    const again = new FileHistoryStore(files, new FakeCrypto());
    await again.load();
    expect(again.list()).toHaveLength(1);
  });

  it('drops entries that do not match the schema', async () => {
    const files = new MemoryFileStore();
    const crypto = new FakeCrypto();
    const blob = await crypto.encrypt(JSON.stringify({ version: 1, entries: [historyEntry(1), { id: 5 }, 'x'] }));
    await files.writeAtomic(HISTORY_FILE, blob);
    const s = new FileHistoryStore(files, crypto);
    await s.load();
    expect(s.list().map((e) => e.id)).toEqual(['id-1']);
  });

  it('serialises concurrent adds so none is lost', async () => {
    const files = new MemoryFileStore();
    const s = new FileHistoryStore(files, new FakeCrypto());
    await s.load();
    await Promise.all([1, 2, 3, 4, 5].map((n) => s.add(historyEntry(n))));
    expect(s.list().map((e) => e.id)).toEqual(['id-5', 'id-4', 'id-3', 'id-2', 'id-1']);
  });

  it('treats a crypto that throws on available() as unavailable', async () => {
    const crypto = new FakeCrypto();
    crypto.available = () => Promise.reject(new Error('boom'));
    const s = new FileHistoryStore(new MemoryFileStore(), crypto);
    await s.load();
    expect(s.available()).toBe(false);
  });

  it('setLimit(0) with a failing remove errors and changes nothing; a retry removes the file', async () => {
    const files = new FailingFiles(new MemoryFileStore());
    const s = new FileHistoryStore(files, new FakeCrypto());
    await s.load();
    await s.add(historyEntry(1));
    files.failWith = 'io';
    expect(await s.setLimit(0)).toEqual({ ok: false, error: 'io' });
    expect(s.list()).toHaveLength(1);
    files.failWith = null;
    expect(await s.setLimit(0)).toEqual({ ok: true, value: undefined });
    expect(await files.inner.read(HISTORY_FILE)).toBeNull();
    expect(s.list()).toHaveLength(0);
  });

  it('setLimit(100) with 150 entries and a failing write errors and leaves the entries', async () => {
    const files = new FailingFiles(new MemoryFileStore());
    const s = new FileHistoryStore(files, new FakeCrypto(), 500);
    await s.load();
    for (let n = 1; n <= 150; n++) await s.add(historyEntry(n));
    files.failWith = 'disk_full';
    expect(await s.setLimit(100)).toEqual({ ok: false, error: 'disk_full' });
    expect(s.list()).toHaveLength(150);
  });

  it('removes leftover history.bin.tmp-* files on load, also with limit 0', async () => {
    const files = new MemoryFileStore();
    await files.writeAtomic(`${HISTORY_FILE}.tmp-abc`, new Uint8Array([1]));
    await new FileHistoryStore(files, new FakeCrypto(), 0).load();
    expect(files.paths()).toEqual([]);
  });
});
