// npm run fetch:models: put tiny, base, Parakeet v3 int8, the current default model and the VAD model in the dev cache
// (SPEC §3.2, §4.9), verified against app/models/catalog.json. Layout: <cache>/models/<id>/<file>. Safe to re-run.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/run.mjs';

const ALWAYS = ['tiny-q5_1', 'base-q5_1', 'parakeet-tdt-0.6b-v3-int8', 'silero-vad'];

export function devCacheDir() {
  if (process.env.FLUISTER_DEV_CACHE) return process.env.FLUISTER_DEV_CACHE;
  const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), '.cache');
  return path.join(base, 'Fluister-dev', 'cache');
}

async function defaultModelId() {
  const src = await readFile(path.join(APP_DIR, 'packages', 'core', 'src', 'settings', 'defaults.ts'), 'utf8');
  const m = /model:\s*'([^']+)'/.exec(src);
  if (!m) throw new Error('speech.model not found in defaults.ts');
  return m[1];
}

async function sha256OfFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function haveFile(file, expected) {
  try {
    const s = await stat(file);
    return s.size === expected.size && (await sha256OfFile(file)) === expected.sha256;
  } catch {
    return false;
  }
}

/** Downloads one catalogue file (https only) to `dest` through a .part file; verifies size and SHA-256 first. */
async function fetchFile(file, dest) {
  if (!file.url.startsWith('https://')) throw new Error(`refusing non-https URL for ${file.name}`);
  const part = `${dest}.part`;
  await mkdir(path.dirname(dest), { recursive: true });
  const res = await fetch(file.url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`${file.name}: HTTP ${res.status}`);
  if (!res.url.startsWith('https://')) throw new Error(`${file.name}: redirected to a non-https URL`);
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
    if (size !== file.size || hash.digest('hex') !== file.sha256)
      throw new Error(`${file.name}: size or hash mismatch`);
    await rename(part, dest);
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
}

export async function fetchModels(ids) {
  const catalog = JSON.parse(await readFile(path.join(APP_DIR, 'models', 'catalog.json'), 'utf8'));
  const root = path.join(devCacheDir(), 'models');
  for (const id of ids) {
    const entry = catalog.find((e) => e.id === id);
    if (!entry) throw new Error(`${id}: not in catalog.json (run npm run pin:models?)`);
    for (const file of entry.files) {
      const dest = path.join(root, id, file.name);
      if (await haveFile(dest, file)) {
        console.log(`ok      ${id}/${file.name}`);
        continue;
      }
      console.log(`fetch   ${id}/${file.name} (${(file.size / 1e6).toFixed(1)} MB)`);
      await fetchFile(file, dest);
    }
  }
  console.log(`models in ${root}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ids = [...new Set([...ALWAYS, await defaultModelId()])];
  try {
    await fetchModels(ids);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
