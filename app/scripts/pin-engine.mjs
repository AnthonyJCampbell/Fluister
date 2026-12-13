// npm run pin:engine [-- --tag bNNNN --variant blas|cpu]: download the chosen whisper.cpp asset once and write
// app/engine/binary.json with the computed SHA-256 and size (SPEC §4.4.3). Hashes are never typed by hand
// (AGENTS.md §6). Windows builds hang off `bNNNN` prereleases of ggml-org/whisper.cpp, not version tags.
// S1a's choice: b5907, the BLAS build (1.3–2× faster than the CPU build for small and turbo).
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { devCacheDir } from './fetch-models.mjs';
import { BINARY_JSON, download } from './fetch-engine.mjs';

const REPO = 'ggml-org/whisper.cpp';
const ASSETS = { cpu: 'whisper-bin-x64.zip', blas: 'whisper-blas-bin-x64.zip' };

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
}

const tag = arg('tag', 'b5907');
const variant = arg('variant', 'blas');
if (!/^b\d+$/.test(tag)) {
  console.error('--tag must look like b5907');
  process.exit(1);
}
const asset = ASSETS[variant];
if (asset === undefined) {
  console.error('--variant must be blas or cpu');
  process.exit(1);
}
const url = `https://github.com/${REPO}/releases/download/${tag}/${asset}`;
try {
  console.log(`download ${url}`);
  const { sha256, size } = await download(url, path.join(devCacheDir(), 'engine', tag, asset));
  const pin = { repo: REPO, tag, variant, asset, url, sha256, size, folder: 'Release' };
  await writeFile(BINARY_JSON, `${JSON.stringify(pin, null, 2)}\n`);
  console.log(`wrote ${path.relative(process.cwd(), BINARY_JSON)}: ${sha256} (${size} bytes)`);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
