// Download a URL to a file (via `<file>.part`) and return its SHA-256, computed while streaming.
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, readFileSync, renameSync, rmSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * Fetches `url` into `dest` unless it is already there with the expected hash.
 * Follows https redirects only. Returns { sha256, bytes, downloaded }.
 */
export async function download(url, dest, { expectedSha256 = null } = {}) {
  if (existsSync(dest)) {
    const sha256 = sha256File(dest);
    if (!expectedSha256 || sha256 === expectedSha256) {
      return { sha256, bytes: readFileSync(dest).length, downloaded: false };
    }
    rmSync(dest);
  }
  mkdirSync(dirname(dest), { recursive: true });
  let current = url;
  let response;
  for (let hops = 0; hops < 10; hops += 1) {
    if (!current.startsWith('https://')) throw new Error(`refusing non-https URL ${current}`);
    response = await fetch(current, { redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      current = new URL(response.headers.get('location'), current).toString();
      continue;
    }
    break;
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  const part = `${dest}.part`;
  const hash = createHash('sha256');
  let bytes = 0;
  const counted = Readable.fromWeb(response.body).map((chunk) => {
    hash.update(chunk);
    bytes += chunk.length;
    return chunk;
  });
  try {
    await pipeline(counted, createWriteStream(part));
  } catch (err) {
    rmSync(part, { force: true });
    throw err;
  }
  const sha256 = hash.digest('hex');
  if (expectedSha256 && sha256 !== expectedSha256) {
    rmSync(part, { force: true });
    throw new Error(`hash mismatch for ${url}: got ${sha256}, expected ${expectedSha256}`);
  }
  renameSync(part, dest);
  return { sha256, bytes, downloaded: true };
}
