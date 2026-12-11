// Downloads the files of models.json into the dev cache and verifies each SHA-256.
// A file that is already there and matches is kept. Downloads go to <name>.part first.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SPIKE_DIR, modelDir } from './lib/paths.mjs';

async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

const { models } = JSON.parse(readFileSync(join(SPIKE_DIR, 'models.json'), 'utf8'));
for (const model of models) {
  const dir = modelDir(model.id);
  mkdirSync(dir, { recursive: true });
  for (const file of model.files) {
    const target = join(dir, file.name);
    if (existsSync(target) && (await sha256File(target)) === file.sha256) {
      console.log(`ok (cached)  ${model.id}/${file.name}`);
      continue;
    }
    const part = `${target}.part`;
    const res = await fetch(file.url, { headers: { 'user-agent': 'fluister-spike' } });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${file.url}`);
    try {
      await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
      if ((await sha256File(part)) !== file.sha256) throw new Error(`SHA-256 mismatch for ${file.name}`);
      renameSync(part, target);
    } finally {
      rmSync(part, { force: true });
    }
    console.log(`ok (fetched) ${model.id}/${file.name} ${file.size} bytes`);
  }
}
