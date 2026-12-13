// A main process for the History e2e tests: one window with the History page, the real IPC handlers and the real
// FileHistoryStore over in-memory files and a fake crypto. Built by build-harness.mjs; never part of the app.
import path from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { FakeCrypto } from '../../packages/core/src/contracts/fakes/crypto';
import { MemoryFileStore } from '../../packages/core/src/contracts/fakes/file-store';
import type { HistoryEntry } from '../../packages/core/src/contracts/history';
import type { HistoryLimit } from '../../packages/core/src/contracts/history';
import { FileHistoryStore } from '../../packages/core/src/history/store';
import { createHistoryImpl, registerHistoryIpc } from '../../packages/desktop/src/main/ipc/history';
import { emit } from '../../packages/desktop/src/main/ipc/register';
import { historyChannels } from '../../packages/desktop/src/shared/ipc/history';

const root = process.env['FLUISTER_HISTORY_ROOT']!;
app.setPath('userData', path.join(root, 'userData'));
app.setPath('sessionData', path.join(root, 'sessionData'));
app.enableSandbox();
app.on('window-all-closed', () => undefined);

const crypto = new FakeCrypto();
let limit: HistoryLimit = 100;
let clipboardBusy = false;
const copied: string[] = [];
const store = new FileHistoryStore(new MemoryFileStore(), crypto, limit);

void app.whenReady().then(async () => {
  await store.load();
  const win = new BrowserWindow({
    width: 860,
    height: 600,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(root, 'preload.cjs'),
    },
  });
  const notifyChanged = () => {
    if (!win.isDestroyed()) emit(win.webContents, historyChannels.changed, undefined);
  };
  registerHistoryIpc(
    ipcMain,
    (e) => (e.senderFrame?.url ?? '').startsWith('file://'),
    createHistoryImpl({
      store: {
        load: () => store.load(),
        available: () => crypto.isAvailable,
        list: () => (limit === 0 ? [] : store.list()),
        add: (e) => store.add(e),
        remove: (id) => store.remove(id),
        clear: () => store.clear(),
        setLimit: (l) => store.setLimit(l),
      },
      limit: () => limit,
      copyText: (text) => {
        if (clipboardBusy) return Promise.resolve({ ok: false as const, error: 'clipboard_busy' as const });
        copied.push(text);
        return Promise.resolve({ ok: true as const, value: undefined });
      },
      notifyChanged,
    }),
  );
  await win.loadFile(path.join(root, 'renderer', 'index.html'));

  const harness = {
    add: async (entry: HistoryEntry) => {
      await store.add(entry);
      notifyChanged();
    },
    stored: () => store.list().map((e) => e.id),
    copied: () => copied,
    setClipboardBusy: (busy: boolean) => {
      clipboardBusy = busy;
    },
    setAvailable: (available: boolean) => {
      crypto.isAvailable = available;
    },
    setLimit: (next: HistoryLimit) => {
      limit = next;
    },
    reload: () => win.webContents.reload(),
  };
  Object.defineProperty(globalThis, '__historyHarness', { value: harness, enumerable: false });
});
