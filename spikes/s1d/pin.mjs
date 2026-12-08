// Writes models.json: sources, sizes and SHA-256 of the Parakeet and VAD files.
// No hash is ever typed by hand: they come from the Hugging Face API (lfs.oid), the GitHub release
// API (asset digest), or are computed here from the downloaded bytes.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PARAKEET_ID, SPIKE_DIR, VAD_ID } from './lib/paths.mjs';

const PARAKEET_REPO = 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
const PARAKEET_COMMIT = 'ed5d745623472f97cfc2e6c2916ee248798fc5a8';
const PARAKEET_FILES = ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'];
const VAD_RELEASE = { repo: 'k2-fsa/sherpa-onnx', tag: 'asr-models', asset: 'silero_vad.onnx' };

async function getJson(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'fluister-spike', accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function hashUrl(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'fluister-spike' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  return { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

async function pinParakeet() {
  const tree = await getJson(`https://huggingface.co/api/models/${PARAKEET_REPO}/tree/${PARAKEET_COMMIT}`);
  const files = [];
  for (const name of PARAKEET_FILES) {
    const entry = tree.find((e) => e.path === name);
    if (!entry) throw new Error(`${name} is not in ${PARAKEET_REPO}@${PARAKEET_COMMIT}`);
    const url = `https://huggingface.co/${PARAKEET_REPO}/resolve/${PARAKEET_COMMIT}/${name}`;
    files.push(entry.lfs
      ? { name, url, size: entry.lfs.size, sha256: entry.lfs.oid, hashFrom: 'huggingface lfs.oid' }
      : { name, url, ...(await hashUrl(url)), hashFrom: 'computed from download' });
  }
  return { id: PARAKEET_ID, repo: PARAKEET_REPO, commit: PARAKEET_COMMIT, licence: 'CC-BY-4.0', files };
}

async function pinVad() {
  const { repo, tag, asset } = VAD_RELEASE;
  const release = await getJson(`https://api.github.com/repos/${repo}/releases/tags/${tag}`);
  const found = release.assets.find((a) => a.name === asset);
  if (!found?.digest?.startsWith('sha256:')) throw new Error(`no sha256 digest for ${asset}`);
  const url = `https://github.com/${repo}/releases/download/${tag}/${asset}`;
  const computed = await hashUrl(url);
  if (`sha256:${computed.sha256}` !== found.digest) throw new Error(`${asset}: download does not match the release digest`);
  return {
    id: VAD_ID,
    repo,
    releaseTag: tag,
    licence: 'MIT (UNVERIFIED; S21)',
    files: [{ name: asset, url, ...computed, hashFrom: 'github asset digest, checked against download' }],
  };
}

const models = [await pinParakeet(), await pinVad()];
writeFileSync(join(SPIKE_DIR, 'models.json'), `${JSON.stringify({ models }, null, 2)}\n`);
console.log(`models.json written: ${models.map((m) => `${m.id} (${m.files.length} files)`).join(', ')}`);
