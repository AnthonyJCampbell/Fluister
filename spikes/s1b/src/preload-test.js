'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('spike', {
  run: (probe, arg) => ipcRenderer.invoke('test:run', probe, arg),
  onLine: (fn) => ipcRenderer.on('test:line', (_e, line) => fn(line)),
});
