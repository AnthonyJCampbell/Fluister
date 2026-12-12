// Shared helpers for app/scripts/*.mjs: run a package's CLI with the current Node, without a shell.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path of app/. */
export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DESKTOP_DIR = path.join(APP_DIR, 'packages', 'desktop');

const require = createRequire(path.join(APP_DIR, 'package.json'));

/** Path of the JS file behind a package's CLI (`bin` in its package.json). */
export function binPath(pkg, name = pkg.split('/').pop()) {
  const pkgJsonPath = require.resolve(`${pkg}/package.json`);
  const { bin } = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
  const rel = typeof bin === 'string' ? bin : bin?.[name];
  if (!rel) throw new Error(`${pkg} has no bin '${name}'`);
  return path.join(path.dirname(pkgJsonPath), rel);
}

/** Runs `node <bin of pkg> ...args` in app/ with inherited stdio; returns the exit code. */
export function runBin(pkg, args, { name, cwd = APP_DIR, env } = {}) {
  return runNode([binPath(pkg, name), ...args], { cwd, env });
}

export function runNode(args, { cwd = APP_DIR, env } = {}) {
  const r = spawnSync(process.execPath, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  if (r.error) {
    console.error(r.error.message);
    return 1;
  }
  return r.status ?? 1;
}

/** Runs another app/scripts/<name>.mjs and returns its exit code. */
export function runScript(name) {
  return runNode([path.join(APP_DIR, 'scripts', `${name}.mjs`)]);
}

/** For stub scripts: the owner slice replaces the file. Exits 1 (SPEC §8.1). */
export function notBuiltYet(owner) {
  console.error(`not built yet (${owner})`);
  process.exit(1);
}

/** Runs steps in order, stops at the first failure, prints a summary. */
export function runSteps(title, steps) {
  const results = [];
  for (const step of steps) {
    const started = Date.now();
    console.log(`\n=== ${title}: ${step} ===`);
    const code = runScript(step);
    results.push({ step, code, s: ((Date.now() - started) / 1000).toFixed(1) });
    if (code !== 0) break;
  }
  console.log(`\n=== ${title} summary ===`);
  for (const r of results) console.log(`${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.step} (${r.s} s)`);
  const failed = results.find((r) => r.code !== 0);
  const skipped = steps.slice(results.length);
  for (const s of skipped) console.log(`skip ${s} (after a failure)`);
  process.exit(failed ? 1 : 0);
}
