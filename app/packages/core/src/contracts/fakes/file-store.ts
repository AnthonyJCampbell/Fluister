// FileStore fake: files in memory, folders implied by paths. Paths use '/' and stay inside the root, as with the
// real adapter (S5). Writes reject with FileError: 'disk_full' past `capacity`, 'io' when `failWrites` is set.
import { FileError, type FileStore } from '../ports';

export interface MemoryFileStoreOptions {
  /** Total bytes the volume holds; unlimited when omitted (freeSpace() is then null). */
  capacity?: number;
}

export class MemoryFileStore implements FileStore {
  private readonly files = new Map<string, Uint8Array>();
  private readonly capacity: number | null;
  /** Makes every write reject with FileError('io'). */
  failWrites = false;
  /** Every path written, in order (for tests). */
  readonly writes: string[] = [];

  constructor(options: MemoryFileStoreOptions = {}) {
    this.capacity = options.capacity ?? null;
  }

  async read(path: string): Promise<Uint8Array | null> {
    const data = this.files.get(normalise(path));
    return data === undefined ? null : data.slice();
  }

  async writeAtomic(path: string, data: Uint8Array): Promise<void> {
    const p = normalise(path, true);
    this.checkWrite(data.length - (this.files.get(p)?.length ?? 0));
    this.files.set(p, data.slice());
    this.writes.push(p);
  }

  async append(path: string, data: Uint8Array): Promise<void> {
    const p = normalise(path, true);
    this.checkWrite(data.length);
    const old = this.files.get(p) ?? new Uint8Array(0);
    const next = new Uint8Array(old.length + data.length);
    next.set(old);
    next.set(data, old.length);
    this.files.set(p, next);
    this.writes.push(p);
  }

  async size(path: string): Promise<number | null> {
    return this.files.get(normalise(path))?.length ?? null;
  }

  async freeSpace(): Promise<number | null> {
    return this.capacity === null ? null : Math.max(0, this.capacity - this.used());
  }

  async remove(path: string): Promise<void> {
    this.files.delete(normalise(path));
  }

  async removeDir(path: string): Promise<void> {
    const prefix = dirPrefix(normalise(path, true));
    for (const key of [...this.files.keys()]) if (key.startsWith(prefix)) this.files.delete(key);
  }

  /** Direct children (files and folders) of `dir`, sorted; [] when it does not exist. '' or '.' is the root. */
  async list(dir: string): Promise<string[]> {
    const prefix = dirPrefix(normalise(dir));
    const names = new Set<string>();
    for (const key of this.files.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      names.add(rest.split('/')[0]!);
    }
    return [...names].sort();
  }

  /** Moves a file (replacing the target) or a whole folder. A missing source rejects with FileError('io'). */
  async rename(from: string, to: string): Promise<void> {
    const src = normalise(from, true);
    const dst = normalise(to, true);
    if (this.failWrites) throw new FileError('io');
    const file = this.files.get(src);
    if (file !== undefined) {
      this.files.delete(src);
      this.files.set(dst, file);
      return;
    }
    const prefix = dirPrefix(src);
    const moved = [...this.files.entries()].filter(([k]) => k.startsWith(prefix));
    if (moved.length === 0) throw new FileError('io');
    for (const [k, v] of moved) {
      this.files.delete(k);
      this.files.set(dirPrefix(dst) + k.slice(prefix.length), v);
    }
  }

  /** Every file path, sorted (for tests). */
  paths(): string[] {
    return [...this.files.keys()].sort();
  }

  private used(): number {
    let n = 0;
    for (const v of this.files.values()) n += v.length;
    return n;
  }

  private checkWrite(extraBytes: number): void {
    if (this.failWrites) throw new FileError('io');
    if (this.capacity !== null && this.used() + extraBytes > this.capacity) throw new FileError('disk_full');
  }
}

/** 'a\\b/./c' → 'a/b/c'. Absolute paths and '..' are refused, as the real adapter refuses to leave its root. */
function normalise(path: string, forWrite = false): string {
  const parts = path
    .replace(/\\/g, '/')
    .split('/')
    .filter((p) => p !== '' && p !== '.');
  if (/^([a-zA-Z]:|\/)/.test(path) || parts.includes('..') || (forWrite && parts.length === 0)) {
    throw new FileError('io');
  }
  return parts.join('/');
}

const dirPrefix = (p: string): string => (p === '' ? '' : `${p}/`);
