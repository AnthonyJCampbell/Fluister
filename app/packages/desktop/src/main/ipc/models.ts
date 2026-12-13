// IPC handlers for the `models` domain (SPEC §3.3, §4.9, §5.4). `createModelsImpl` is pure: the model store, the
// settings and the way a model is switched on are injected, so a test can drive every page state without Electron.
import type { CatalogEntry } from '@fluister/core/contracts/catalog';
import type { ModelStore } from '@fluister/core/contracts/stores';
import { modelLabel, type MeasuredRtf } from '@fluister/core/models/index';
import { modelsChannels, type ModelView } from '../../shared/ipc/models';
import {
  type DomainImpl,
  type IpcMainLike,
  type IpcRefused,
  type Registration,
  registerDomain,
  type SenderCheck,
} from './register';

export type ModelsIpc = DomainImpl<typeof modelsChannels>;

export function registerModelsIpc(
  ipc: IpcMainLike,
  isOurs: SenderCheck,
  impl: Partial<ModelsIpc> = {},
  onRefused?: (err: IpcRefused) => void,
): Registration {
  return registerDomain(ipc, isOurs, modelsChannels, impl, onRefused);
}

/** app/models/measured.json → RTF per catalogue id. Entries without a finite, positive `rtf` are left out. */
export function measuredFromJson(json: unknown): MeasuredRtf {
  const models = (json as { models?: Record<string, { rtf?: unknown } | undefined> } | null)?.models ?? {};
  const out: Record<string, { rtf: number }> = {};
  for (const [id, m] of Object.entries(models)) {
    if (typeof m?.rtf === 'number' && Number.isFinite(m.rtf) && m.rtf > 0) out[id] = { rtf: m.rtf };
  }
  return out;
}

export interface ModelsDeps {
  store: ModelStore;
  /** The model in `speech.model`. */
  activeId(): string;
  /** D33 (SPEC §4.4.3): false when the models folder path is not printable ASCII; Whisper models are then unavailable. */
  whisperSupported: boolean;
  /** The default model's id (labelled "Recommended"). */
  defaultId: string;
  /** app/models/measured.json (S1a); empty until it exists. */
  measured(): MeasuredRtf;
  /** Makes `id` the model dictation uses: stores `speech.model` and loads the engine. */
  activate(id: string): Promise<{ ok: true } | { ok: false; error: 'engine_failed' }>;
  /** Tells the page about download progress, and that the list changed. */
  emitProgress(p: { id: string; phase: 'downloading' | 'verifying'; fraction: number }): void;
  emitChanged(): void;
}

/** Progress at or above this means the bytes are in and only the SHA-256 check is left. */
const VERIFYING_FROM = 0.995;

export function createModelsImpl(deps: ModelsDeps): ModelsIpc {
  type Running = { controller: AbortController; promise: Promise<Awaited<ReturnType<ModelsIpc['download']>>> };
  const running = new Map<string, Running>();
  const speechEntries = (): CatalogEntry[] => deps.store.catalog().filter((e) => e.engine !== 'vad');

  return {
    async list() {
      const installed = new Map((await deps.store.installed()).map((m) => [m.id, m]));
      const active = deps.activeId();
      const measured = deps.measured();
      return speechEntries().map((e): ModelView => {
        const label = modelLabel(e.id, deps.defaultId, measured);
        return {
          id: e.id,
          name: e.name,
          engine: e.engine,
          sizeBytes: e.files.reduce((n, f) => n + f.size, 0),
          builtIn: installed.get(e.id)?.builtIn ?? false,
          installed: installed.has(e.id),
          active: e.id === active,
          recommended: label === 'recommended',
          slow: label === 'slow',
          ...(measured[e.id]?.rtf === undefined ? {} : { rtf: measured[e.id]!.rtf! }),
          unavailable: e.engine === 'whisper' && !deps.whisperSupported,
          large: e.large,
        };
      });
    },

    download({ id }) {
      // A second request for a model that is already downloading joins the first; it must not replace its controller,
      // or Cancel would abort the wrong one.
      const existing = running.get(id);
      if (existing) return existing.promise;
      const controller = new AbortController();
      const promise = (async () => {
        deps.emitProgress({ id, phase: 'downloading', fraction: 0 });
        try {
          const res = await deps.store.download(id, {
            signal: controller.signal,
            onProgress: (fraction) =>
              deps.emitProgress({ id, phase: fraction >= VERIFYING_FROM ? 'verifying' : 'downloading', fraction }),
          });
          return res.ok ? { ok: true as const, value: undefined } : { ok: false as const, error: res.error };
        } finally {
          running.delete(id);
          deps.emitChanged();
        }
      })();
      running.set(id, { controller, promise });
      return promise;
    },

    cancel({ id }) {
      running.get(id)?.controller.abort();
    },

    async delete({ id }) {
      const res = await deps.store.remove(id);
      if (res.ok) deps.emitChanged();
      return res.ok ? { ok: true as const, value: undefined } : { ok: false as const, error: res.error };
    },

    async use({ id }) {
      if (!(await deps.store.isInstalled(id))) return { ok: false as const, error: 'not_installed' as const };
      const res = await deps.activate(id);
      if (!res.ok) return { ok: false as const, error: res.error };
      deps.emitChanged();
      return { ok: true as const, value: undefined };
    },
  };
}
