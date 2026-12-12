// SPEC §4.9: downloading every file of a catalogue entry. Streams through FileStore.append and Hasher; each file goes
// to `<id>/<name>.part`, is verified, and only when every file of the entry is verified are they renamed. Cancel or
// failure removes the entry's folder. A VAD entry returns null (it is not a speech model).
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

const isAbort = (e: unknown): boolean => e instanceof Error && e.name === 'AbortError';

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
  const fail = async (error: DownloadError): Promise<Result<InstalledModel | null, DownloadError>> => {
    await cleanup();
    return { ok: false, error };
  };

  // A previous complete install is replaced only at the very end; start from a clean folder of parts.
  await files.removeDir(dir).catch(() => undefined);
  try {
    for (const file of entry.files) {
      if (opts.signal.aborted) return await fail('cancelled');
      const part = `${dir}/${file.name}.part`;
      const res = await http.get(file.url, {
        signal: opts.signal,
        onBytes: (n) => report(Math.min(n, file.size)),
      });
      if (!res.ok) return await fail('download_failed');
      const hash = hasher.sha256();
      let received = 0;
      for await (const chunk of res.value) {
        if (opts.signal.aborted) return await fail('cancelled');
        received += chunk.length;
        if (received > file.size) return await fail('hash_mismatch');
        hash.update(chunk);
        await files.append(part, chunk);
      }
      if (hash.digest() !== file.sha256) return await fail('hash_mismatch');
      done += file.size;
      report(0);
    }
    for (const file of entry.files) await files.rename(`${dir}/${file.name}.part`, `${dir}/${file.name}`);
  } catch (e) {
    if (isAbort(e) || opts.signal.aborted) return fail('cancelled');
    if (e instanceof FileError) return fail(e.code === 'disk_full' ? 'disk_full' : 'download_failed');
    return fail('download_failed');
  }
  opts.onProgress(1);
  // The VAD model is not a speech model, so there is nothing to report as installed (ModelStore contract).
  if (entry.engine === 'vad') return { ok: true, value: null };
  return {
    ok: true,
    value: { id: entry.id, engine: entry.engine, files: entry.files.map((f) => `${dir}/${f.name}`), builtIn: false },
  };
}
