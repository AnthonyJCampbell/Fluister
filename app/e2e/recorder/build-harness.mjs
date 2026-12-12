// Builds harness-main.ts to <outDir>/main.cjs. With --run <mode> [arg] it then starts it on the real microphone,
// after `npm run build` (docs/v2/manual-checks/S14.md). Modes: measure [n], listen [seconds], fallback, cues, idle.
//   node e2e/recorder/build-harness.mjs <outDir> [--run <mode> [arg]]
// FLUISTER_HARNESS_ENTRY=app-main.ts builds the app-wiring main for app-recorder.e2e.ts instead (S14b).
import { spawn } from 'node:child_process';
import { builtinModules, createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');
const [outArg, flag, mode, arg] = process.argv.slice(2);
const outDir = path.resolve(outArg);

await build({
  configFile: false,
  root: appRoot,
  logLevel: 'warn',
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: path.join(here, process.env.FLUISTER_HARNESS_ENTRY ?? 'harness-main.ts'),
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

if (flag === '--run') {
  const electron = createRequire(import.meta.url)('electron');
  spawn(electron, [path.join(outDir, 'main.cjs')], {
    stdio: 'inherit',
    env: {
      ...process.env,
      FLUISTER_RECORDER_ROOT: outDir,
      FLUISTER_RECORDER_DIST: path.join(appRoot, 'packages', 'desktop', 'dist'),
      FLUISTER_RECORDER_RUN: mode ?? 'measure',
      FLUISTER_RECORDER_ARG: arg ?? '',
    },
  });
}
