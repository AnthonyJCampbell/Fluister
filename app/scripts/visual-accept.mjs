// npm run visual:accept -- <folder>   (SPEC §8.7, S34)
// Turns the actual screenshots of a failed visual run into baselines. <folder> is a downloaded `test-reports-e2e`
// artifact (or its test-results folder): gh run download <run-id> -n test-reports-e2e -D <folder>
//
// Only files named <name>-actual.png under test-results/visual/<test>/<screen>/ are copied, to
// e2e/visual/baselines/<screen>/<name>.png. Expected and diff images, reports and traces are ignored. Anything that
// looks wrong (a name that is not lower-case words with dashes, another depth, a file that is not a PNG, a link, two
// tests writing the same baseline) is refused, and then nothing at all is copied.
import { copyFile, lstat, mkdir, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/run.mjs';

export const BASELINES_DIR = path.join(APP_DIR, 'e2e', 'visual', 'baselines');
const ACTUAL = '-actual.png';
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Far above any screenshot of a window (a full-page gallery is a few hundred kB). */
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * @typedef {{ from: string, to: string }} Copy
 * @typedef {{ file: string, reason: string }} Refusal
 * @typedef {{ copies: Copy[], refused: Refusal[] }} Plan
 */

/** Every file under dir, links included (not followed). */
async function walk(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((e) => !e.isDirectory()).map((e) => path.join(e.parentPath, e.name));
}

async function isPng(file) {
  const handle = await open(file, 'r');
  try {
    const head = Buffer.alloc(PNG_SIGNATURE.length);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return bytesRead === head.length && head.equals(PNG_SIGNATURE);
  } finally {
    await handle.close();
  }
}

/** "name-retry2" → 2, "name" → 0: a retry is a later run of the same test. */
const retryOf = (testDir) => Number(/-retry(\d+)$/.exec(testDir)?.[1] ?? 0);
const testOf = (testDir) => testDir.replace(/-retry\d+$/, '');

/**
 * What would be copied from `folder` into `baselinesDir`, and what is refused. Changes nothing.
 * @param {string} folder
 * @param {string} [baselinesDir]
 * @returns {Promise<Plan>}
 */
export async function planAccept(folder, baselinesDir = BASELINES_DIR) {
  const root = path.resolve(folder);
  const info = await lstat(root).catch(() => null);
  if (info === null || !info.isDirectory()) return { copies: [], refused: [{ file: root, reason: 'not a folder' }] };

  /** @type {Refusal[]} */
  const refused = [];
  /** @type {Map<string, { from: string, test: string, retry: number }[]>} baseline → candidates */
  const byBaseline = new Map();
  for (const file of await walk(root)) {
    if (!file.endsWith(ACTUAL)) continue;
    const parts = path.relative(root, file).split(path.sep);
    const v = parts.indexOf('visual');
    // test-results/visual/<test>/<screen>/<name>-actual.png, or visual/<test>/... when given test-results itself.
    const underVisual = v !== -1 && (v === 0 || parts[v - 1] === 'test-results');
    const rest = underVisual ? parts.slice(v + 2) : [];
    if (!underVisual || rest.length !== 2) {
      refused.push({ file, reason: 'not test-results/visual/<test>/<screen>/<name>-actual.png' });
      continue;
    }
    const [screen, actual] = /** @type {[string, string]} */ (rest);
    const name = actual.slice(0, -ACTUAL.length);
    if (!NAME.test(screen) || !NAME.test(name)) {
      refused.push({ file, reason: 'screen and name must be lower-case letters, digits and dashes' });
      continue;
    }
    const stat = await lstat(file);
    if (!stat.isFile()) {
      refused.push({ file, reason: 'not a regular file (a link?)' });
      continue;
    }
    if (stat.size > MAX_BYTES || !(await isPng(file))) {
      refused.push({ file, reason: 'not a PNG screenshot' });
      continue;
    }
    const to = path.join(baselinesDir, screen, `${name}.png`);
    const testDir = /** @type {string} */ (parts[v + 1]);
    const list = byBaseline.get(to) ?? [];
    list.push({ from: file, test: testOf(testDir), retry: retryOf(testDir) });
    byBaseline.set(to, list);
  }

  /** @type {Copy[]} */
  const copies = [];
  for (const [to, list] of byBaseline) {
    if (new Set(list.map((c) => c.test)).size > 1) {
      for (const c of list) refused.push({ file: c.from, reason: `another test also writes ${to}` });
      continue;
    }
    const last = list.reduce((a, b) => (b.retry > a.retry ? b : a));
    copies.push({ from: last.from, to });
  }
  if (copies.length === 0 && refused.length === 0) {
    refused.push({ file: root, reason: 'no actual images (*-actual.png) in this folder' });
  }
  return { copies, refused };
}

/**
 * Copies the planned images, but only when nothing was refused.
 * @param {string} folder
 * @param {string} [baselinesDir]
 * @returns {Promise<Plan>}
 */
export async function acceptBaselines(folder, baselinesDir = BASELINES_DIR) {
  const plan = await planAccept(folder, baselinesDir);
  if (plan.refused.length > 0) return { copies: [], refused: plan.refused };
  for (const { from, to } of plan.copies) {
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
  }
  return plan;
}

async function main() {
  const folder = process.argv[2];
  if (folder === undefined) {
    console.error('usage: npm run visual:accept -- <downloaded test-reports-e2e folder>');
    return 1;
  }
  const { copies, refused } = await acceptBaselines(folder);
  if (refused.length > 0) {
    console.error('Refused, so nothing was copied:');
    for (const r of refused) console.error(`  ${r.file}: ${r.reason}`);
    return 1;
  }
  for (const c of copies) console.log(`baseline ${path.relative(APP_DIR, c.to).split(path.sep).join('/')}`);
  console.log(
    `${copies.length} baseline(s) updated. Commit them in a commit of their own, and name each changed screen ` +
      'and why in the pull request summary (SPEC §8.7).',
  );
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(await main());
