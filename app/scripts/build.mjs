// npm run build: Vite builds (no dev server, SPEC §3.1) into packages/desktop/dist/:
//   main/main.cjs              main process (workspace packages bundled; native modules and electron external)
//   preload/<name>.cjs         one bundle per src/preload/<name>.ts (sandboxed preloads cannot load chunks)
//   workers/<name>.cjs         one bundle per src/workers/<name>.ts (utilityProcess entries, e.g. the speech host)
//   renderer/<page>/index.html one page per src/<page>/index.html, served on app://fluister/<page>/
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { DESKTOP_DIR } from './lib/run.mjs';

const SRC = path.join(DESKTOP_DIR, 'src');
const DIST = path.join(DESKTOP_DIR, 'dist');
/** Native modules stay external and ship as dependencies of packages/desktop (SPEC §3.2). */
const NATIVE = ['koffi', 'sherpa-onnx-node', 'uiohook-napi'];
const NOT_PAGES = new Set(['main', 'preload', 'workers', 'shared', 'ui']);

const nodeExternal = [
  'electron',
  /^electron\/.+/,
  /^node:/,
  ...builtinModules,
  ...NATIVE.flatMap((m) => [m, new RegExp(`^${m}/`)]),
];

function entriesIn(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('.d.ts'))
    .map((f) => ({ name: f.slice(0, -3), file: path.join(dir, f) }));
}

/** A CommonJS bundle for the Node side (main, preload, worker). */
async function buildNode(entry, outDir, fileName) {
  await build({
    configFile: false,
    root: DESKTOP_DIR,
    logLevel: 'warn',
    mode: 'production',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: entry,
      outDir,
      emptyOutDir: false,
      target: 'node22',
      minify: false,
      sourcemap: false,
      rolldownOptions: {
        external: nodeExternal,
        output: { format: 'cjs', entryFileNames: fileName, codeSplitting: false },
      },
    },
  });
}

async function buildRenderer() {
  const pages = existsSync(SRC)
    ? readdirSync(SRC, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !NOT_PAGES.has(d.name) && existsSync(path.join(SRC, d.name, 'index.html')))
        .map((d) => d.name)
    : [];
  if (pages.length === 0) return [];
  await build({
    configFile: false,
    root: SRC,
    base: '/',
    logLevel: 'warn',
    mode: 'production',
    plugins: [react()],
    build: {
      outDir: path.join(DIST, 'renderer'),
      emptyOutDir: true,
      target: 'chrome140',
      // No inline scripts anywhere: the CSP is script-src 'self' (SPEC §3.7).
      modulePreload: { polyfill: false },
      assetsInlineLimit: 0,
      sourcemap: false,
      rolldownOptions: { input: Object.fromEntries(pages.map((p) => [p, path.join(SRC, p, 'index.html')])) },
    },
  });
  return pages;
}

const started = Date.now();
rmSync(DIST, { recursive: true, force: true });
await buildNode(path.join(SRC, 'main', 'main.ts'), path.join(DIST, 'main'), 'main.cjs');
const preloads = entriesIn(path.join(SRC, 'preload'));
for (const p of preloads) await buildNode(p.file, path.join(DIST, 'preload'), `${p.name}.cjs`);
const workers = entriesIn(path.join(SRC, 'workers'));
for (const w of workers) await buildNode(w.file, path.join(DIST, 'workers'), `${w.name}.cjs`);
const pages = await buildRenderer();
console.log(
  `build: main, ${preloads.length} preload(s), ${workers.length} worker(s), pages [${pages.join(', ')}] ` +
    `in ${((Date.now() - started) / 1000).toFixed(1)} s`,
);
