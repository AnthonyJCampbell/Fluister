// npm run pin:models: write app/models/catalog.json (SPEC §4.9). Hugging Face files: the SHA-256 is the `lfs.oid`
// the API reports for the pinned commit. Files that are not LFS objects, or not on Hugging Face: downloaded and hashed
// here. Nobody types a hash by hand. Run it again after changing a source below, then commit catalog.json.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_DIR } from './lib/run.mjs';

const HF = 'https://huggingface.co';
const WHISPER_REPO = 'ggerganov/whisper.cpp';
// Latest commit of the repository when this was pinned (2026-12-09). Change it only on purpose.
const WHISPER_COMMIT = '5359861c739e955e79d9a303bcbc70fb988958b1';

const WHISPER = [
  ['tiny-q5_1', 'Tiny', 'ggml-tiny-q5_1.bin', false],
  ['base-q5_1', 'Base', 'ggml-base-q5_1.bin', false],
  ['small-q5_1', 'Small', 'ggml-small-q5_1.bin', false],
  ['medium-q5_0', 'Medium', 'ggml-medium-q5_0.bin', true],
  ['large-v3-q5_0', 'Large v3', 'ggml-large-v3-q5_0.bin', true],
  ['large-v3-turbo-q5_0', 'Large v3 Turbo', 'ggml-large-v3-turbo-q5_0.bin', true],
];

/** Sources. `repo` + `commit` = Hugging Face (`/resolve/<commit>/<file>`); `urls` = hosted elsewhere (https only). */
export const SOURCES = [
  ...WHISPER.map(([id, name, file, large]) => ({
    id,
    engine: 'whisper',
    name,
    large,
    repo: WHISPER_REPO,
    commit: WHISPER_COMMIT,
    files: [file],
  })),
  // Parakeet and VAD: repositories and commits from the S1d spike (PR #39).
  {
    id: 'parakeet-tdt-0.6b-v3-int8',
    engine: 'parakeet',
    name: 'Parakeet TDT 0.6B v3 (int8)',
    large: false,
    repo: 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
    commit: 'ed5d745623472f97cfc2e6c2916ee248798fc5a8',
    files: ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'],
  },
  {
    id: 'silero-vad',
    engine: 'vad',
    name: 'Silero VAD',
    large: false,
    repo: 'csukuangfj/vad',
    commit: 'fba88cd2e921609e7675c3aaf51e0b9b295da4bc',
    files: ['silero_vad.onnx'],
  },
];

async function getJson(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

/** Downloads a URL (https only) and returns its size and SHA-256. */
export async function hashDownload(url) {
  if (!url.startsWith('https://')) throw new Error(`refusing non-https URL ${url}`);
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of res.body) {
    hash.update(chunk);
    size += chunk.length;
  }
  return { size, sha256: hash.digest('hex') };
}

export async function pinEntry(src) {
  const files = [];
  let infos = new Map();
  if (src.repo) {
    const list = await getJson(`${HF}/api/models/${src.repo}/paths-info/${src.commit}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paths: src.files }),
    });
    infos = new Map(list.map((i) => [i.path, i]));
  }
  for (const file of src.files) {
    const url = src.repo ? `${HF}/${src.repo}/resolve/${src.commit}/${file}` : src.urls[file];
    const info = infos.get(file);
    if (src.repo && !info) throw new Error(`${src.id}: ${file} not found at ${src.commit}`);
    const pinned = info?.lfs ? { size: info.lfs.size, sha256: info.lfs.oid } : await hashDownload(url);
    files.push({ name: file, url, sha256: pinned.sha256, size: pinned.size });
  }
  return { id: src.id, engine: src.engine, name: src.name, files, large: src.large };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const entries = [];
  for (const src of SOURCES) {
    console.log(`pinning ${src.id}`);
    entries.push(await pinEntry(src));
  }
  const out = path.join(APP_DIR, 'models', 'catalog.json');
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(entries, null, 2)}\n`);
  console.log(`wrote ${out}`);
}
