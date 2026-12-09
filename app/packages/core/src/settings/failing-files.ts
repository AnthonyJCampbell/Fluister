// Test helper for the store tests (core and desktop): a FileStore that fails its writes on demand, like a full disk.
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
