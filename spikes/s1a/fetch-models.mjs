// node fetch-models.mjs [--only base-q5_1,...]
// Downloads the whisper candidates of SPEC §4.4.1 from ggerganov/whisper.cpp on Hugging Face, pinned to one
// commit, into the dev cache. Each file is checked against the `lfs.oid` (SHA-256) the Hugging Face API reports
// for that commit. Writes results/models.json. Multilingual models only: the `.en` ones cannot write Dutch.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { download } from './lib/download.mjs';
import { RESULTS_DIR, whisperModelPath } from './lib/paths.mjs';

export const HF_REPO = 'ggerganov/whisper.cpp';
export const HF_COMMIT = '5359861c739e955e79d9a303bcbc70fb988958b1';

export const WHISPER_MODELS = Object.freeze({
  'base-q5_1': 'ggml-base-q5_1.bin',
  'base-q8_0': 'ggml-base-q8_0.bin',
  'small-q5_1': 'ggml-small-q5_1.bin',
  'small-q8_0': 'ggml-small-q8_0.bin',
  'large-v3-turbo-q5_0': 'ggml-large-v3-turbo-q5_0.bin',
  'large-v3-turbo-q8_0': 'ggml-large-v3-turbo-q8_0.bin',
});

async function lfsInfo(files) {
  const body = new URLSearchParams();
  for (const f of files) body.append('paths', f);
  const res = await fetch(`https://huggingface.co/api/models/${HF_REPO}/paths-info/${HF_COMMIT}`, { method: 'POST', body });
  if (!res.ok) throw new Error(`Hugging Face API ${res.status}`);
  const out = {};
  for (const entry of await res.json()) out[entry.path] = { sha256: entry.lfs?.oid ?? null, size: entry.lfs?.size ?? entry.size };
  return out;
}

async function main() {
  const { values } = parseArgs({ options: { only: { type: 'string' } } });
  const ids = values.only ? values.only.split(',') : Object.keys(WHISPER_MODELS);
  const info = await lfsInfo(ids.map((id) => WHISPER_MODELS[id]));
  const result = { repo: HF_REPO, commit: HF_COMMIT, models: {} };
  for (const id of ids) {
    const file = WHISPER_MODELS[id];
    const expected = info[file]?.sha256;
    if (!/^[0-9a-f]{64}$/.test(expected ?? '')) throw new Error(`${file}: no lfs.oid from Hugging Face`);
    const url = `https://huggingface.co/${HF_REPO}/resolve/${HF_COMMIT}/${file}`;
    const { sha256, bytes } = await download(url, whisperModelPath(file), { expectedSha256: expected });
    result.models[id] = { file, url, sha256, size: bytes, lfsOidMatches: sha256 === expected };
    console.log(`${id}: ${bytes} bytes, ${sha256 === expected ? 'hash ok' : 'HASH MISMATCH'}`);
  }
  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(join(RESULTS_DIR, 'models.json'), `${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1]?.endsWith('fetch-models.mjs')) await main();
