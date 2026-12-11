// Test helper for the store tests (core and desktop): a FileStore that fails its writes on demand, like a full disk.
import { describe, expect, it } from 'vitest';
import { MemoryFileStore } from '../contracts/fakes/index';
import { FileError, type FileStore } from '../contracts/ports';

export class FailingFiles implements FileStore {
  failWith: 'disk_full' | 'io' | null = null;

  constructor(readonly inner: FileStore) {}

  private guard(): void {
    if (this.failWith !== null) throw new FileError(this.failWith);
  }

  read = (p: string) => this.inner.read(p);
  size = (p: string) => this.inner.size(p);
  freeSpace = () => this.inner.freeSpace();
  list = (d: string) => this.inner.list(d);
  removeDir = (p: string) => this.inner.removeDir(p);
  async writeAtomic(p: string, d: Uint8Array): Promise<void> {
    this.guard();
    return this.inner.writeAtomic(p, d);
  }
  async append(p: string, d: Uint8Array): Promise<void> {
    this.guard();
    return this.inner.append(p, d);
  }
  async remove(p: string): Promise<void> {
    this.guard();
    return this.inner.remove(p);
  }
  async rename(a: string, b: string): Promise<void> {
    this.guard();
    return this.inner.rename(a, b);
  }
}

describe('FailingFiles', () => {
  it('passes everything through until told to fail, then rejects writes with that code', async () => {
    const f = new FailingFiles(new MemoryFileStore());
    await f.writeAtomic('a', new Uint8Array([1]));
    await f.append('a', new Uint8Array([2]));
    expect(await f.size('a')).toBe(2);
    expect(await f.list('')).toEqual(['a']);
    expect(await f.freeSpace()).toBeNull();
    f.failWith = 'disk_full';
    await expect(f.writeAtomic('a', new Uint8Array())).rejects.toMatchObject({ code: 'disk_full' });
    await expect(f.append('a', new Uint8Array())).rejects.toMatchObject({ code: 'disk_full' });
    await expect(f.remove('a')).rejects.toMatchObject({ code: 'disk_full' });
    await expect(f.rename('a', 'b')).rejects.toMatchObject({ code: 'disk_full' });
    f.failWith = null;
    await f.rename('a', 'b');
    await f.removeDir('nothing');
    expect(await f.read('b')).not.toBeNull();
  });
});
