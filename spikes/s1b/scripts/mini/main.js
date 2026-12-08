'use strict';
// Diagnostic: smallest possible window, to tell an environment problem from a spike bug.
const { app, BrowserWindow } = require('electron');
const path = require('node:path');

if (process.env.S1B_LOG_DIR) app.setPath('userData', path.join(process.env.S1B_LOG_DIR, 'userData-mini'));
app.whenReady().then(() => {
  const sandbox = !process.argv.includes('--mini-unsandboxed-renderer');
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox, contextIsolation: true } });
  win.webContents.on('render-process-gone', (_e, d) => { console.log(`MINI gone ${d.reason} ${d.exitCode} sandbox=${sandbox}`); app.exit(1); });
  win.webContents.on('did-finish-load', () => { console.log(`MINI loaded sandbox=${sandbox}`); app.exit(0); });
  win.loadURL('data:text/html,<p>hi</p>');
});
