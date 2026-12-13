// Builds the History harness into <outDir>: main.cjs, preload.cjs and renderer/index.html.
//   node e2e/history/build-harness.mjs <outDir>
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');
const outDir = path.resolve(process.argv[2]);

async function buildNode(entry, fileName) {
  await build({
    configFile: false,
    root: appRoot,
    logLevel: 'warn',
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: path.join(here, entry),
      outDir,
      emptyOutDir: false,
      target: 'node22',
      minify: false,
      rolldownOptions: {
        external: ['electron', /^node:/, ...builtinModules],
        output: { format: 'cjs', entryFileNames: fileName, codeSplitting: false },
      },
    },
  });
}

await buildNode('harness-main.ts', 'main.cjs');
await buildNode('preload.ts', 'preload.cjs');
await build({
  configFile: false,
  root: path.join(here, 'page'),
  base: './',
  logLevel: 'warn',
  mode: 'production',
  plugins: [react()],
  build: {
    outDir: path.join(outDir, 'renderer'),
    emptyOutDir: true,
    target: 'chrome140',
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    rolldownOptions: { input: path.join(here, 'page', 'index.html') },
  },
});
