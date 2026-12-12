// SPEC §4.9: the ModelStore. Downloaded models live in `<id>/` of `files`; built-in models (shipped in
// `<resources>/models/`) are looked up in `builtIn` and cannot be deleted.
import type { CatalogEntry } from '../contracts/catalog';
import type { InstalledModel } from '../contracts/engine';
import type { Clock, FileStore, Hasher, Http, Logger } from '../contracts/ports';
import type { ModelStore } from '../contracts/stores';
import { downloadEntry } from './download';

export interface ModelStoreDeps {
  catalog: CatalogEntry[];
  /** Root of downloaded models. */
  files: FileStore;
  /** Root of the built-in models, if the build ships any. */
  builtIn?: FileStore;
  http: Http;
  hasher: Hasher;
  clock?: Clock;
  logger?: Logger;
}

export function createModelStore(deps: ModelStoreDeps): ModelStore {
  const { catalog, files, builtIn, http, hasher, clock, logger } = deps;
  const find = (id: string): CatalogEntry | undefined => catalog.find((e) => e.id === id);

  async function complete(root: FileStore, entry: CatalogEntry): Promise<boolean> {
    for (const f of entry.files) {
      if ((await root.size(`${entry.id}/${f.name}`)) !== f.size) return false;
    }
    return true;
  }
  const where = async (entry: CatalogEntry): Promise<'builtIn' | 'downloaded' | null> => {
    if (builtIn && (await complete(builtIn, entry))) return 'builtIn';
    return (await complete(files, entry)) ? 'downloaded' : null;
  };

  async function doDownload(
    id: string,
    opts: Parameters<ModelStore['download']>[1],
  ): ReturnType<ModelStore['download']> {
    const entry = find(id);
    if (!entry) return { ok: false, error: 'unknown_model' };
    const at = await where(entry);
    if (at !== null) {
      opts.onProgress(1);
      if (entry.engine === 'vad') return { ok: true, value: null };
      return {
        ok: true,
        value: {
          id,
          engine: entry.engine,
          files: entry.files.map((f) => `${id}/${f.name}`),
          builtIn: at === 'builtIn',
        },
      };
    }
    const started = clock?.now() ?? 0;
    const bytes = entry.files.reduce((n, f) => n + f.size, 0);
    logger?.event('download_started', { model: id, bytes });
    const res = await downloadEntry({ files, http, hasher }, entry, opts);
    logger?.event('download_finished', {
      model: id,
      bytes,
      ms: (clock?.now() ?? 0) - started,
      result: res.ok ? 'ok' : res.error,
    });
    return res;
  }

  type DownloadResult = ReturnType<ModelStore['download']>;
  const inFlight = new Map<string, DownloadResult>();

  return {
    catalog: () => catalog,

    async installed(): Promise<InstalledModel[]> {
      const out: InstalledModel[] = [];
      for (const entry of catalog) {
        if (entry.engine === 'vad') continue;
        const at = await where(entry);
        if (at === null) continue;
        out.push({
          id: entry.id,
          engine: entry.engine,
          files: entry.files.map((f) => `${entry.id}/${f.name}`),
          builtIn: at === 'builtIn',
        });
      }
      return out;
    },

    async isInstalled(id) {
      const entry = find(id);
      return entry !== undefined && (await where(entry)) !== null;
    },

    download(id, opts) {
      const running = inFlight.get(id);
      if (running) return running;
      const p = (async () => {
        try {
          return await doDownload(id, opts);
        } finally {
          inFlight.delete(id);
        }
      })();
      inFlight.set(id, p);
      return p;
    },

    async remove(id) {
      const entry = find(id);
      if (!entry) return { ok: false, error: 'not_installed' };
      if (builtIn && (await complete(builtIn, entry))) return { ok: false, error: 'built_in' };
      if (!(await complete(files, entry))) {
        // Leftover parts of an interrupted download are cleaned up too.
        await files.removeDir(id).catch(() => undefined);
        return { ok: false, error: 'not_installed' };
      }
      try {
        await files.removeDir(id);
      } catch {
        return { ok: false, error: 'io' };
      }
      return { ok: true, value: undefined };
    },
  };
}
