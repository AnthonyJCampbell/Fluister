// Writes models.json: sources, sizes and SHA-256 of the Parakeet and VAD files.
// No hash is ever typed by hand: they come from the Hugging Face API (lfs.oid) or, for files that
// are not stored with LFS, are computed here from the downloaded bytes.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PARAKEET_ID, SPIKE_DIR, VAD_ID } from './lib/paths.mjs';

const PARAKEET_REPO = 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
const PARAKEET_COMMIT = 'ed5d745623472f97cfc2e6c2916ee248798fc5a8';
const PARAKEET_FILES = ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'];
// Same maintainer as the Parakeet export (sherpa-onnx). Finds exactly the same speech as the asset
// `silero_vad.onnx` of k2-fsa/sherpa-onnx's `asr-models` release (results/quiet-vad.json), and unlike
// that asset it can be pinned to a commit (SPEC §4.9).
const VAD_REPO = 'csukuangfj/vad';
const VAD_COMMIT = 'fba88cd2e921609e7675c3aaf51e0b9b295da4bc';

async function get(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'fluister-spike' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res;
}

async function hashUrl(url) {
  const bytes = Buffer.from(await (await get(url)).arrayBuffer());
  return { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

async function pin(id, repo, commit, licence, names) {
  const tree = await (await get(`https://huggingface.co/api/models/${repo}/tree/${commit}`)).json();
  const files = [];
  for (const name of names) {
    const entry = tree.find((e) => e.path === name);
    if (!entry) throw new Error(`${name} is not in ${repo}@${commit}`);
    const url = `https://huggingface.co/${repo}/resolve/${commit}/${name}`;
    files.push(entry.lfs
      ? { name, url, size: entry.lfs.size, sha256: entry.lfs.oid, hashFrom: 'huggingface lfs.oid' }
      : { name, url, ...(await hashUrl(url)), hashFrom: 'computed from download' });
  }
  return { id, repo, commit, licence, files };
}

const models = [
  await pin(PARAKEET_ID, PARAKEET_REPO, PARAKEET_COMMIT, 'CC-BY-4.0', PARAKEET_FILES),
  await pin(VAD_ID, VAD_REPO, VAD_COMMIT, 'MIT (UNVERIFIED; S21)', ['silero_vad.onnx']),
];
writeFileSync(join(SPIKE_DIR, 'models.json'), `${JSON.stringify({ models }, null, 2)}\n`);
console.log(`models.json written: ${models.map((m) => `${m.id} (${m.files.length} files)`).join(', ')}`);
