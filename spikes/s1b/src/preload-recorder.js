'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('spike', {
  event: (ev, fields) => ipcRenderer.send('rec:event', ev, fields),
  frame: (pcm, peak, rate) => ipcRenderer.send('rec:frame', { pcm, peak, rate }),
  onCommand: (fn) => ipcRenderer.on('rec:cmd', (_e, cmd) => fn(cmd)),
});
