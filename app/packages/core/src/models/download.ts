// SPEC §4.9: downloading every file of a catalogue entry. Streams through FileStore.append and Hasher; each file goes
// to `<id>/<name>.part`, is verified, and only when every file of the entry is verified are they renamed. A VAD entry
// returns null (it is not a speech model).
//
// Resume (S26, D38): next to each part is a sidecar `<name>.part.json` naming the pinned url, size and sha256 it
// belongs to. After a network failure or a crash the part and sidecar stay; the next run hashes the bytes on disk,
// asks the server for the rest (`Range`) and verifies the WHOLE file against the pinned SHA-256, exactly as before.
// Cancel, a hash mismatch and a part that does not match its sidecar delete the entry's folder or the part.
import type { CatalogEntry } from '../contracts/catalog';
import type { InstalledModel } from '../contracts/engine';
import { FileError, type FileStore, type Hasher, type Http } from '../contracts/ports';
import type { DownloadError } from '../contracts/stores';
import type { Result } from '../contracts/types';

export interface DownloadDeps {
  files: FileStore;
  http: Http;
  hasher: Hasher;
}

/** Free space we want beyond the model's own size: 5 % (temp files, filesystem slack) but at least 64 MiB, so a
 * volume that fits the model to the byte does not fill up for the rest of the system and fail midway. */
export const freeSpaceMargin = (total: number): number => Math.max(64 * 1024 * 1024, Math.ceil(total * 0.05));

const isAbort = (e: unknown): boolean => e instanceof Error && e.name === 'AbortError';

/** What a part file belongs to. If any of it differs from the catalogue entry, the part is not trusted. */
interface Sidecar {
  url: string;
  size: number;
  sha256: string;
}

const CHUNK = 4 * 1024 * 1024;
const dec = new TextDecoder();
const enc = new TextEncoder();

/** Downloads `entry` into `<entry.id>/` of `deps.files`. Progress only increases and ends at 1. */
export async function downloadEntry(
  deps: DownloadDeps,
  entry: CatalogEntry,
  opts: { signal: AbortSignal; onProgress(fraction: number): void },
): Promise<Result<InstalledModel | null, DownloadError>> {
  const { files, http, hasher } = deps;
  const total = entry.files.reduce((n, f) => n + f.size, 0);
  const dir = entry.id;
  let done = 0;
  let reported = 0;
  const report = (bytesOfThisFile: number): void => {
    const f = Math.min(1, (done + bytesOfThisFile) / total);
    if (f > reported && f < 1) {
      reported = f;
      opts.onProgress(f);
    }
  };
  const cleanup = async (): Promise<void> => {
    await files.removeDir(dir).catch(() => undefined);
  };
  /** `keep`: leave parts and sidecars for a later resume (interruptions); otherwise the folder goes. */
  const fail = async (error: DownloadError, keep = false): Promise<Result<InstalledModel | null, DownloadError>> => {
    if (!keep) await cleanup();
    return { ok: false, error };
  };
  const partOf = (name: string): string => `${dir}/${name}.part`;
  const sidecarOf = (name: string): string => `${partOf(name)}.json`;
  const drop = async (name: string): Promise<void> => {
    await files.remove(partOf(name)).catch(() => undefined);
    await files.remove(sidecarOf(name)).catch(() => undefined);
  };
  /** Bytes of a part we may resume: it needs a sidecar that matches the pinned file, and a size within it. */
  const resumable = async (file: CatalogEntry['files'][number]): Promise<number> => {
    const size = await files.size(partOf(file.name)).catch(() => null);
    if (size === null) return 0;
    let ok: boolean;
    try {
      const raw = await files.read(sidecarOf(file.name));
      const m = raw === null ? null : (JSON.parse(dec.decode(raw)) as Partial<Sidecar>);
      ok = m !== null && m.url === file.url && m.size === file.size && m.sha256 === file.sha256;
    } catch {
      ok = false;
    }
    if (!ok || size <= 0 || size > file.size) {
      await drop(file.name);
      return 0;
    }
    return size;
  };

  try {
    // Free-space check before writing a byte: what is still to fetch (parts on disk count as fetched) plus a margin.
    // `null` = the volume cannot say, so we try and let a full disk fail later.
    let missing = total;
    for (const f of entry.files) missing -= Math.min(f.size, (await files.size(partOf(f.name)).catch(() => null)) ?? 0);
    const free = await files.freeSpace().catch(() => null);
    if (free !== null && free < missing + freeSpaceMargin(total)) return await fail('disk_full');

    // Finished files are replaced only at the very end; a stale final file would block the rename.
    for (const file of entry.files) await files.remove(`${dir}/${file.name}`).catch(() => undefined);

    for (const file of entry.files) {
      if (opts.signal.aborted) return await fail('cancelled');
      const part = partOf(file.name);
      let offset = await resumable(file);
      let hash = hasher.sha256();
      const restart = async (): Promise<void> => {
        await drop(file.name);
        offset = 0;
        hash = hasher.sha256();
      };
      if (offset > 0) {
        // Re-hash what is on disk: the final check covers the whole file, resumed or not.
        const prefix = await files.read(part);
        if (prefix === null || prefix.length !== offset) await restart();
        else for (let i = 0; i < prefix.length; i += CHUNK) hash.update(prefix.subarray(i, i + CHUNK));
      }
      let received = offset;
      let base = offset;
      report(offset);

      if (received < file.size) {
        let res = await http.get(file.url, {
          signal: opts.signal,
          ...(offset > 0 ? { from: offset } : {}),
          onBytes: (n) => report(Math.min(base + n, file.size)),
        });
        if (!res.ok && offset > 0 && res.error !== 'http_status') {
          // A lost connection (or a refused redirect) is not the server refusing the range: keep part and sidecar.
          return await fail('download_failed', true);
        }
        if (!res.ok && offset > 0) {
          // The server refused the range (416, a changed file): start this file over once.
          await restart();
          received = 0;
          base = 0;
          res = await http.get(file.url, { signal: opts.signal, onBytes: (n) => report(Math.min(n, file.size)) });
        }
        if (!res.ok) return await fail('download_failed', true);
        if (offset > 0 && res.value.status !== 206) {
          // The server ignored Range and sends the whole file: drop the part and take it from the start.
          await restart();
          received = 0;
          base = 0;
        }
        if (offset === 0) {
          const side: Sidecar = { url: file.url, size: file.size, sha256: file.sha256 };
          try {
            await files.writeAtomic(sidecarOf(file.name), enc.encode(JSON.stringify(side)));
          } catch (e) {
            // Do not leave the response unread (an unread body is cancelled by GC and can reject later).
            await res.value[Symbol.asyncIterator]().return?.(undefined);
            throw e;
          }
        }
        for await (const chunk of res.value) {
          if (opts.signal.aborted) return await fail('cancelled');
          received += chunk.length;
          if (received > file.size) return await fail('hash_mismatch');
          hash.update(chunk);
          await files.append(part, chunk);
        }
        // A body that ends early is an interruption, not a bad file: keep the part for the next try.
        if (received < file.size) return await fail('download_failed', true);
      }
      if (hash.digest() !== file.sha256) return await fail('hash_mismatch');
      done += file.size;
      report(0);
    }
    for (const file of entry.files) {
      await files.rename(partOf(file.name), `${dir}/${file.name}`);
      await files.remove(sidecarOf(file.name)).catch(() => undefined);
    }
  } catch (e) {
    if (isAbort(e) || opts.signal.aborted) return fail('cancelled');
    // A write that fails (full disk, I/O error) is not an interruption of the transfer: the folder goes, so a
    // failed download never leaves space-eating parts behind. Only a lost connection keeps them for a resume.
    if (e instanceof FileError) return fail(e.code === 'disk_full' ? 'disk_full' : 'download_failed');
    return fail('download_failed', true);
  }
  opts.onProgress(1);
  // The VAD model is not a speech model, so there is nothing to report as installed (ModelStore contract).
  if (entry.engine === 'vad') return { ok: true, value: null };
  return {
    ok: true,
    value: { id: entry.id, engine: entry.engine, files: entry.files.map((f) => `${dir}/${f.name}`), builtIn: false },
  };
}
