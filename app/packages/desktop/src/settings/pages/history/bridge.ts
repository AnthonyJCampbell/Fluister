// The History page's view of the preload: `window.fluisterSettings.history`. Connecting it is a later, separate step
// (preload/settings.ts); the e2e harness has its own preload that provides it.
import type { Entry } from './model';

export interface HistoryList {
  available: boolean;
  enabled: boolean;
  entries: Entry[];
}
export type Done<E extends string> = { ok: true; value: undefined } | { ok: false; error: E };

export interface HistoryBridge {
  list(): Promise<HistoryList>;
  copy(id: string): Promise<Done<'not_found' | 'clipboard_busy'>>;
  delete(id: string): Promise<Done<'disk_full' | 'io'>>;
  clear(): Promise<Done<'disk_full' | 'io'>>;
  onChanged(listener: () => void): () => void;
}

/** Looked up on each call, so importing the page in a unit test does not need the preload's window. */
export const historyBridge: HistoryBridge = new Proxy({} as HistoryBridge, {
  get: (_target, name) =>
    (window as unknown as { fluisterSettings: { history: Record<string | symbol, unknown> } }).fluisterSettings.history[
      name
    ],
});
