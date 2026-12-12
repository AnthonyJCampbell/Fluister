// Can Playwright's _electron attach to the packaged spike (inspect fuse off)? And, as a control, to the dev run?
// Writes one JSON line per target to spikes/s1b/raw/playwright-attach.jsonl.
import { _electron } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const rawDir = path.join(root, 'raw');
fs.mkdirSync(rawDir, { recursive: true });
const out = path.join(rawDir, 'playwright-attach.jsonl');
// Playwright can reject an internal promise after launch() already failed; record it instead of crashing.
process.on('unhandledRejection', (e) => console.log(JSON.stringify({ unhandledRejection: e?.name ?? String(e) })));

const targets = [
  { name: 'packaged', executablePath: path.join(root, 'dist', 'win-unpacked', 'Fluister Spike.exe'), args: ['--attach-probe'] },
  { name: 'dev', executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), args: [root, '--attach-probe'] },
];

for (const t of targets) {
  const started = Date.now();
  const result = { target: t.name, at: new Date().toISOString() };
  let app = null;
  try {
    app = await _electron.launch({ executablePath: t.executablePath, args: t.args, timeout: 20000, env: { ...process.env, S1B_LOG_DIR: rawDir } });
    result.launched = true;
    result.isPackaged = await app.evaluate(({ app: a }) => a.isPackaged);
    const win = await app.firstWindow({ timeout: 10000 });
    result.firstWindowUrl = win.url();
  } catch (e) {
    result.launched = result.launched ?? false;
    result.error = e.name;
    result.message = String(e.message).split('\n')[0].split(os.homedir()).join('~').split(os.userInfo().username).join('<user>').slice(0, 200);
  } finally {
    result.ms = Date.now() - started;
    if (app) await app.close().catch(() => {});
  }
  fs.appendFileSync(out, JSON.stringify(result) + '\n');
  console.log(JSON.stringify(result));
}
