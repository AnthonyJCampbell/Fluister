// Builds harness-main.ts to <outDir>/main.cjs. With --demo [nearPointer] it then starts it, after `npm run build`.
//   node e2e/overlay/build-harness.mjs <outDir> [--demo [nearPointer]]
import { spawn } from 'node:child_process';
import { builtinModules, createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');
const [outArg, flag, demoPosition] = process.argv.slice(2);
const outDir = path.resolve(outArg);

await build({
  configFile: false,
  root: appRoot,
  logLevel: 'warn',
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: path.join(here, 'harness-main.ts'),
    outDir,
    emptyOutDir: false,
    target: 'node22',
    minify: false,
    rolldownOptions: {
      external: ['electron', /^node:/, ...builtinModules],
      output: { format: 'cjs', entryFileNames: 'main.cjs', codeSplitting: false },
    },
  },
});

if (flag === '--demo') {
  const electron = createRequire(import.meta.url)('electron');
  spawn(electron, [path.join(outDir, 'main.cjs')], {
    stdio: 'inherit',
    env: {
      ...process.env,
      FLUISTER_OVERLAY_ROOT: outDir,
      FLUISTER_OVERLAY_DIST: path.join(appRoot, 'packages', 'desktop', 'dist'),
      FLUISTER_OVERLAY_DEMO: demoPosition ?? 'bottomCenter',
    },
  });
}
