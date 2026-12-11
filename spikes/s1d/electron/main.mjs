// A windowless Electron main process that starts the utilityProcess once and prints what it reports.
import { app, utilityProcess } from 'electron';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [wav, outFile] = process.argv.slice(-2);
// Keep Electron's own profile out of %APPDATA%.
app.setPath('userData', join(process.env.TEMP, 'fluister-s1d-electron'));

app.whenReady().then(() => {
  const child = utilityProcess.fork(join(import.meta.dirname, 'child.mjs'), [wav], { stdio: 'inherit' });
  let report = null;
  child.on('message', (message) => {
    report = message;
    child.kill();
  });
  child.on('exit', (code) => {
    writeFileSync(outFile, `${JSON.stringify(report ?? { ok: false, error: `child exited ${code} without a report` }, null, 1)}\n`);
    app.exit(report?.ok ? 0 : 1);
  });
});
