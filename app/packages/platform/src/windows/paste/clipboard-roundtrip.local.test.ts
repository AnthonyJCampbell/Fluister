// S13 local test (SPEC §8.2 test:local): the real Windows clipboard through Electron 45 and real SendInput.
// Electron's clipboard exists only in an Electron main process, so this bundles the paste code with Vite and runs
// clipboard-roundtrip.harness.cjs in Electron. Keys go only to the harness's own window. Reports ENVIRONMENT-SKIPPED
// (never a silent pass) when the clipboard or the window focus cannot be proven to work.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '../../../../..');
// Inside app/node_modules, so the bundle's require('koffi') resolves to the installed module.
const outDir = path.join(appRoot, 'node_modules', '.cache', 's13-clipboard-roundtrip');
const posix = (p: string) => p.replace(/\\/g, '/');

interface Check {
  name: string;
  ok: boolean;
  detail: unknown;
}

async function bundlePasteCode(): Promise<string> {
  mkdirSync(outDir, { recursive: true });
  const entry = path.join(outDir, 'entry.ts');
  writeFileSync(
    entry,
    [
      `export { createWindowsPaste } from '${posix(path.join(here, 'deliver.ts'))}';`,
      `export { electronClipboard, win32Keys } from '${posix(path.join(here, 'system.ts'))}';`,
      `export * from '${posix(path.join(here, 'formats.ts'))}';`,
      `export { inputStructSize } from '${posix(path.join(here, '../win32/input.ts'))}';`,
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
  return path.join(outDir, 'paste.cjs');
}

describe('clipboard round trip on the real Windows clipboard', () => {
  it('writes, restores and pastes as §4.7 says', async (ctx) => {
    if (process.platform !== 'win32') {
      console.warn('ENVIRONMENT-SKIPPED: not Windows');
      ctx.skip();
    }
    const electron = createRequire(import.meta.url)('electron') as string;
    const bundle = await bundlePasteCode();
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const run = spawnSync(electron, [path.join(here, 'clipboard-roundtrip.harness.cjs'), bundle], {
      env,
      encoding: 'utf8',
      timeout: 45_000,
      windowsHide: false,
    });
    const line = run.stdout.split(/\r?\n/).find((l) => l.startsWith('S13RESULT '));
    expect(line, `harness printed no result (exit ${run.status}); stderr: ${run.stderr.slice(0, 2000)}`).toBeDefined();
    const result = JSON.parse(line!.slice('S13RESULT '.length)) as {
      skipped?: string;
      crashed?: string;
      checks?: Check[];
      errors?: unknown[];
    };
    if (result.skipped !== undefined) {
      console.warn(`ENVIRONMENT-SKIPPED: ${result.skipped}`);
      ctx.skip();
    }
    expect(result.crashed).toBeUndefined();
    const checks = result.checks ?? [];
    for (const c of checks.filter((c) => typeof c.detail === 'string' && c.detail.startsWith('ENVIRONMENT-SKIPPED'))) {
      console.warn(`${c.name}: ${String(c.detail)}`);
    }
    expect(checks.length).toBeGreaterThan(20);
    // The SendInput part either ran or says why not.
    const names = checks.map((c) => c.name);
    expect(names.includes('own window received both pastes') || names.includes('real paste into own window')).toBe(
      true,
    );
    console.info(`S13 round trip: ${checks.length} checks: ${names.join(' | ')}`);
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(result.errors).toEqual([]);
  });
});
