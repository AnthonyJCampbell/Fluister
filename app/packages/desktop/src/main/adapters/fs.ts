// Real FileStore (SPEC §3.3): files below one root folder. Paths are relative, use '/' and may not leave the root.
// Writes reject with FileError('disk_full' | 'io'); writeAtomic writes a temp file in the same folder, flushes it and
// renames it over the target, so a crash leaves the old file or the new one, never half of one.
import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { FileError, type FileStore } from '@fluister/core/contracts/ports';

const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';

function toFileError(e: unknown): FileError {
  if (e instanceof FileError) return e;
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  return new FileError(code === 'ENOSPC' || code === 'EDQUOT' ? 'disk_full' : 'io');
}

export class NodeFileStore implements FileStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  async read(p: string): Promise<Uint8Array | null> {
    const full = this.resolve(p);
    try {
      return new Uint8Array(await fsp.readFile(full));
    } catch (e) {
      if (isMissing(e)) return null;
      throw toFileError(e);
    }
  }

  async writeAtomic(p: string, data: Uint8Array): Promise<void> {
    const full = this.resolve(p, true);
    const tmp = `${full}.tmp-${randomBytes(6).toString('hex')}`;
    try {
      await fsp.mkdir(path.dirname(full), { recursive: true });
      const handle = await fsp.open(tmp, 'w');
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fsp.rename(tmp, full);
    } catch (e) {
      await fsp.rm(tmp, { force: true }).catch(() => undefined);
      throw toFileError(e);
    }
  }

  async append(p: string, data: Uint8Array): Promise<void> {
    const full = this.resolve(p, true);
    try {
      await fsp.mkdir(path.dirname(full), { recursive: true });
      await fsp.appendFile(full, data);
    } catch (e) {
      throw toFileError(e);
    }
  }

  async size(p: string): Promise<number | null> {
    try {
      return (await fsp.stat(this.resolve(p))).size;
    } catch (e) {
      if (isMissing(e)) return null;
      throw toFileError(e);
    }
  }

  async freeSpace(): Promise<number | null> {
    try {
      await fsp.mkdir(this.root, { recursive: true });
      const s = await fsp.statfs(this.root);
      return Number(s.bavail) * Number(s.bsize);
    } catch {
      return null;
    }
  }

  async remove(p: string): Promise<void> {
    try {
      await fsp.rm(this.resolve(p, true), { force: true });
    } catch (e) {
      throw toFileError(e);
    }
  }

  async removeDir(p: string): Promise<void> {
    try {
      await fsp.rm(this.resolve(p, true), { recursive: true, force: true });
    } catch (e) {
      throw toFileError(e);
    }
  }

  async list(dir: string): Promise<string[]> {
    try {
      return await fsp.readdir(this.resolve(dir));
    } catch (e) {
      if (isMissing(e) || (e as NodeJS.ErrnoException).code === 'ENOTDIR') return [];
      throw toFileError(e);
    }
  }

  async rename(from: string, to: string): Promise<void> {
    const dst = this.resolve(to, true);
    try {
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      await fsp.rename(this.resolve(from, true), dst);
    } catch (e) {
      throw toFileError(e);
    }
  }

  /** Absolute path of a root-relative one; anything that would leave the root is refused as 'io'. */
  private resolve(p: string, forWrite = false): string {
    const parts = p
      .replace(/\\/g, '/')
      .split('/')
      .filter((x) => x !== '' && x !== '.');
    if (/^([a-zA-Z]:|\/)/.test(p) || parts.includes('..') || (forWrite && parts.length === 0)) {
      throw new FileError('io');
    }
    return path.join(this.root, ...parts);
  }
}
