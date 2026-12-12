// npm run fetch:engine: download the pinned whisper.cpp release (app/engine/binary.json) into the dev cache, verify its
// SHA-256 and size, and unpack it (SPEC §3.2, §4.4.3). Safe to re-run: a verified zip is not downloaded again.
// Layout: <cache>/engine/<tag>/<asset>                     the zip, as pinned
//         <cache>/engine/<tag>/<variant>/<folder>/          the release folder (whisper-server.exe, DLLs), unmodified
// A mismatch fails the script (exit 1) and leaves no file behind.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { devCacheDir } from './fetch-models.mjs';
import { APP_DIR } from './lib/run.mjs';

export const BINARY_JSON = path.join(APP_DIR, 'engine', 'binary.json');
/** The files the app runs; their presence marks a complete unpack. */
const REQUIRED = ['whisper-server.exe', 'whisper-cli.exe'];

export async function readPin(file = BINARY_JSON) {
  const pin = JSON.parse(await readFile(file, 'utf8'));
  for (const k of ['tag', 'asset', 'variant', 'url', 'sha256', 'size', 'folder']) {
    if (pin[k] === undefined || pin[k] === '') throw new Error(`binary.json: ${k} is missing`);
  }
  if (!/^[0-9a-f]{64}$/.test(pin.sha256)) throw new Error('binary.json: sha256 is not 64 lowercase hex digits');
  if (!pin.url.startsWith('https://')) throw new Error('binary.json: url must be https');
  return pin;
}

/** <cache>/engine/<tag>/<variant>/<folder>: the engine folder for dev runs and tests. */
export function devEngineDir(pin, cache = devCacheDir()) {
  return path.join(cache, 'engine', pin.tag, pin.variant, pin.folder);
}

export async function sha256OfFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * Downloads `url` (https only, also after redirects) to `dest` through a .part file. Returns { sha256, size } of what
 * arrived; with `expected`, a different size or hash throws and nothing is kept.
 */
export async function download(url, dest, expected = null) {
  if (!url.startsWith('https://')) throw new Error('refusing a non-https URL');
  await mkdir(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  if (!res.url.startsWith('https://')) throw new Error('redirected to a non-https URL');
  const hash = createHash('sha256');
  let size = 0;
  const tap = new Transform({
    transform(chunk, _enc, cb) {
      hash.update(chunk);
      size += chunk.length;
      cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body), tap, createWriteStream(part));
    const sha256 = hash.digest('hex');
    if (expected !== null && (size !== expected.size || sha256 !== expected.sha256)) {
      throw new Error(`size or SHA-256 mismatch (got ${size} bytes, ${sha256})`);
    }
    await rename(part, dest);
    return { sha256, size };
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
}

async function verified(file, pin) {
  try {
    const s = await stat(file);
    return s.size === pin.size && (await sha256OfFile(file)) === pin.sha256;
  } catch {
    return false;
  }
}

/** Unpacks the zip next to the target and moves it into place, so a broken unpack never looks complete. */
async function unpack(zip, pin, cache) {
  const variantDir = path.join(cache, 'engine', pin.tag, pin.variant);
  const tmp = `${variantDir}.unpack`;
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  // bsdtar reads zip files; no shell, no extra dependency. On Windows the system's own tar.exe by absolute path: Git
  // Bash puts GNU tar first on PATH, which takes "C:" for a remote host and cannot read zip files.
  const tar =
    process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  const r = spawnSync(tar, ['-xf', zip, '-C', tmp], { stdio: 'inherit', shell: false });
  if (r.status !== 0) {
    await rm(tmp, { recursive: true, force: true });
    throw new Error('could not unpack the engine zip (tar)');
  }
  for (const f of REQUIRED) {
    if (!existsSync(path.join(tmp, pin.folder, f))) {
      await rm(tmp, { recursive: true, force: true });
      throw new Error(`the release has no ${pin.folder}/${f}`);
    }
  }
  await writeFile(path.join(tmp, pin.folder, '.fluister-sha256'), `${pin.sha256}\n`);
  await rm(variantDir, { recursive: true, force: true });
  await rename(tmp, variantDir);
}

async function unpacked(pin, cache) {
  const dir = devEngineDir(pin, cache);
  try {
    const mark = (await readFile(path.join(dir, '.fluister-sha256'), 'utf8')).trim();
    return mark === pin.sha256 && REQUIRED.every((f) => existsSync(path.join(dir, f)));
  } catch {
    return false;
  }
}

export async function fetchEngine(pin, cache = devCacheDir()) {
  const zip = path.join(cache, 'engine', pin.tag, pin.asset);
  if (await verified(zip, pin)) {
    console.log(`ok      ${pin.tag}/${pin.asset}`);
  } else {
    console.log(`fetch   ${pin.tag}/${pin.asset} (${(pin.size / 1e6).toFixed(1)} MB)`);
    await download(pin.url, zip, { sha256: pin.sha256, size: pin.size });
  }
  if (await unpacked(pin, cache)) console.log(`ok      ${pin.tag}/${pin.variant}/${pin.folder}`);
  else {
    console.log(`unpack  ${pin.tag}/${pin.variant}/${pin.folder}`);
    await unpack(zip, pin, cache);
  }
  console.log(`engine in ${devEngineDir(pin, cache)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await fetchEngine(await readPin());
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
