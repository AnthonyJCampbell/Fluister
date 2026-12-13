// IPC handlers for the `history` domain (SPEC §3.3, §4.8, §5.4). The page lists, copies, deletes one entry and clears
// all; search filters the list in the renderer. The store, the clipboard and the "history changed" notification are
// injected, so this file has no Electron in it.
import type { HistoryStore } from '@fluister/core/contracts/stores';
import type { Result } from '@fluister/core/contracts/types';
import { historyChannels } from '../../shared/ipc/history';
import {
  type DomainImpl,
  type IpcMainLike,
  type IpcRefused,
  type Registration,
  registerDomain,
  type SenderCheck,
} from './register';

export type HistoryIpc = DomainImpl<typeof historyChannels>;

export interface HistoryIpcDeps {
  store: HistoryStore;
  /** `history.limit` from the settings; 0 means history is turned off. */
  limit(): number;
  /** Writes text to the clipboard (Platform.paste.copy); never pastes. */
  copyText(text: string): Promise<Result<void, 'clipboard_busy'>>;
  /** Tells every open page that the list changed (the `history:changed` event). */
  notifyChanged(): void;
}

/** The handlers behind the history channels. */
export function createHistoryImpl(deps: HistoryIpcDeps): HistoryIpc {
  return {
    list: () => ({ available: deps.store.available(), enabled: deps.limit() > 0, entries: deps.store.list() }),
    async copy({ id }) {
      const entry = deps.store.list().find((e) => e.id === id);
      if (entry === undefined) return { ok: false, error: 'not_found' };
      const copied = await deps.copyText(entry.text);
      return copied.ok ? { ok: true, value: undefined } : { ok: false, error: 'clipboard_busy' };
    },
    async delete({ id }) {
      const removed = await deps.store.remove(id);
      deps.notifyChanged();
      return removed.ok ? { ok: true, value: undefined } : { ok: false, error: removed.error };
    },
    async clear() {
      const cleared = await deps.store.clear();
      deps.notifyChanged();
      return cleared.ok ? { ok: true, value: undefined } : { ok: false, error: cleared.error };
    },
  };
}

export function registerHistoryIpc(
  ipc: IpcMainLike,
  isOurs: SenderCheck,
  impl: Partial<HistoryIpc> = {},
  onRefused?: (err: IpcRefused) => void,
): Registration {
  return registerDomain(ipc, isOurs, historyChannels, impl, onRefused);
}
