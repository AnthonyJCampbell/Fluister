// The harness's own preload: what the real Settings preload will expose as `fluisterSettings.history` once the page is
// connected. Named functions only, like every preload (SPEC §3.7).
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('fluisterSettings', {
  history: {
    list: () => ipcRenderer.invoke('history:list'),
    copy: (id: string) => ipcRenderer.invoke('history:copy', { id }),
    delete: (id: string) => ipcRenderer.invoke('history:delete', { id }),
    clear: () => ipcRenderer.invoke('history:clear'),
    onChanged(listener: () => void): () => void {
      const on = () => listener();
      ipcRenderer.on('history:changed', on);
      return () => void ipcRenderer.removeListener('history:changed', on);
    },
  },
});
