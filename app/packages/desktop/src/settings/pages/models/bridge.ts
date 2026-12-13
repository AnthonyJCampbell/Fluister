// The Models page's view of the preload (`window.fluisterSettings.models`, preload/settings.ts). Looked up on each call,
// so importing the page in a unit test does not need the preload's window.
import type { ModelView } from '../../../shared/ipc/models';

export type DownloadError = 'unknown_model' | 'download_failed' | 'hash_mismatch' | 'disk_full' | 'cancelled';
export type Done<E extends string> = { ok: true; value: undefined } | { ok: false; error: E };
export interface Progress {
  id: string;
  phase: 'downloading' | 'verifying';
  fraction: number;
}

export interface ModelsBridge {
  list(): Promise<ModelView[]>;
  download(id: string): Promise<Done<DownloadError>>;
  cancel(id: string): Promise<void>;
  remove(id: string): Promise<Done<'built_in' | 'not_installed' | 'io'>>;
  use(id: string): Promise<Done<'not_installed' | 'engine_failed'>>;
  onProgress(listener: (p: Progress) => void): () => void;
  onChanged(listener: () => void): () => void;
}

export const modelsBridge: ModelsBridge = new Proxy({} as ModelsBridge, {
  get: (_target, name) =>
    (window as unknown as { fluisterSettings: { models: Record<string | symbol, unknown> } }).fluisterSettings.models[
      name
    ],
});
