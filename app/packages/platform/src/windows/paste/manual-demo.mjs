// S13 manual check (docs/v2/manual-checks/S13.md), until S16 wires delivery into the app.
// Usage, in app/:  node packages/platform/src/windows/paste/manual-demo.mjs [clipboard|shiftInsert|copyOnly] [on|off]
// Bundles the paste code with Vite and runs manual-demo.harness.cjs in Electron.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '../../../../..');
const outDir = path.join(appRoot, 'node_modules', '.cache', 's13-manual-demo');
const posix = (p) => p.replace(/\\/g, '/');

mkdirSync(outDir, { recursive: true });
const entry = path.join(outDir, 'entry.ts');
writeFileSync(
  entry,
  [
    `export { createWindowsPaste } from '${posix(path.join(here, 'deliver.ts'))}';`,
    `export { electronClipboard, win32Keys } from '${posix(path.join(here, 'system.ts'))}';`,
  ].join('\n'),
);
await build({
  configFile: false,
  logLevel: 'warn',
  root: appRoot,
  build: {
    outDir,
    emptyOutDir: false,
    minify: false,
    target: 'node22',
    lib: { entry, formats: ['cjs'], fileName: () => 'paste.cjs' },
    rollupOptions: { external: ['electron', 'koffi', /^node:/] },
  },
});

const electron = createRequire(import.meta.url)('electron');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(
  electron,
  [path.join(here, 'manual-demo.harness.cjs'), path.join(outDir, 'paste.cjs'), ...process.argv.slice(2)],
  { env, stdio: 'inherit' },
);
child.on('exit', (code) => process.exit(code ?? 0));
