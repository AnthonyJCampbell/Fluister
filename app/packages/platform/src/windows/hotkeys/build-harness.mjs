// Builds hotkeys.local-harness.ts to <outDir>/main.cjs (Electron cannot load TypeScript). Used by
// hotkeys.local.test.ts, and by the manual check (docs/v2/manual-checks/S12.md) with --demo, which then starts it.
//   node packages/platform/src/windows/hotkeys/build-harness.mjs <outDir> [--demo]
import { spawn } from 'node:child_process';
import { builtinModules, createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '../../../../..');
const require = createRequire(import.meta.url);
const [outArg, flag] = process.argv.slice(2);
if (outArg === undefined) {
  console.error('usage: node build-harness.mjs <outDir> [--demo]');
  process.exit(2);
}
const outDir = path.resolve(outArg);

await build({
  configFile: false,
  root: appRoot,
  logLevel: 'warn',
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: path.join(here, 'hotkeys.local-harness.ts'),
    outDir,
    emptyOutDir: false,
    target: 'node22',
    minify: false,
    rolldownOptions: {
      external: ['electron', 'koffi', /^node:/, ...builtinModules],
      // The output may live outside app/ (a temp folder), so the external koffi is required by its absolute path.
      output: {
        format: 'cjs',
        entryFileNames: 'main.cjs',
        codeSplitting: false,
        paths: { koffi: require.resolve('koffi') },
      },
    },
  },
});

if (flag === '--demo') {
  spawn(require('electron'), [path.join(outDir, 'main.cjs'), '--demo'], { stdio: 'inherit' });
}
