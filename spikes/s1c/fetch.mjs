// node fetch.mjs [run-id]
// Downloads into the dev cache: public audio, ggml models (checked against Hugging Face lfs.oid),
// the official CPU build (checked against the release asset digest) and, with a run id, the CI artifacts.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, copyFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CI, CPU_BUILD, ENCODERS, MODELS, PARAKEET_GGML, ROOT, SAMPLES, WHISPER_COMMIT, WHISPER_MODELS } from './lib/paths.mjs';
import { readWav, repeatTo, writeWav } from './lib/wav.mjs';

const headers = { 'user-agent': 'fluister-spike' };

async function get(url) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${new URL(url).pathname}`);
  return res;
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function download(url, target, expected) {
  if (!existsSync(target)) {
    const part = `${target}.part`;
    await pipeline(Readable.fromWeb((await get(url)).body), createWriteStream(part));
    renameSync(part, target);
  }
  if (expected && (await sha256(target)) !== expected) {
    rmSync(target);
    throw new Error(`checksum mismatch, deleted: ${target}`);
  }
  return target;
}

async function cpuBuild() {
  if (existsSync(join(CPU_BUILD, 'whisper-server.exe')) || existsSync(join(CPU_BUILD, 'Release', 'whisper-server.exe'))) return;
  const release = await (await get('https://api.github.com/repos/ggml-org/whisper.cpp/releases/tags/b5907')).json();
  const asset = release.assets.find((a) => a.name === 'whisper-bin-x64.zip');
  const zip = await download(asset.browser_download_url, join(ROOT, asset.name), asset.digest.replace('sha256:', ''));
  mkdirSync(CPU_BUILD, { recursive: true });
  execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', zip, '-C', CPU_BUILD]);
}

async function models() {
  mkdirSync(MODELS, { recursive: true });
  const pins = {};
  const wanted = { 'ggerganov/whisper.cpp': Object.values(WHISPER_MODELS), 'ggml-org/parakeet-GGUF': [PARAKEET_GGML] };
  for (const [repo, names] of Object.entries(wanted)) {
    const { sha } = await (await get(`https://huggingface.co/api/models/${repo}`)).json();
    const tree = await (await get(`https://huggingface.co/api/models/${repo}/tree/${sha}`)).json();
    pins[repo] = { commit: sha, files: {} };
    for (const name of names) {
      const oid = tree.find((f) => f.path === name)?.lfs?.oid;
      if (!oid) throw new Error(`no lfs.oid for ${name}`);
      await download(`https://huggingface.co/${repo}/resolve/${sha}/${name}`, join(MODELS, name), oid);
      pins[repo].files[name] = oid;
    }
  }
  writeFileSync(join(ROOT, 'models-used.json'), JSON.stringify(pins, null, 2));
}

/** jfk.wav, five English and five Dutch FLEURS clips (CC-BY-4.0), and 5 s / 28 s latency clips. */
async function samples() {
  mkdirSync(SAMPLES, { recursive: true });
  const jfk = await download(`https://raw.githubusercontent.com/ggml-org/whisper.cpp/${WHISPER_COMMIT}/samples/jfk.wav`, join(SAMPLES, 'jfk.wav'));
  writeWav(join(SAMPLES, 'jfk-5s.wav'), repeatTo(readWav(jfk), 5));
  writeWav(join(SAMPLES, 'jfk-28s.wav'), repeatTo(readWav(jfk), 28));

  const clips = [{ name: 'jfk', lang: 'en', file: 'jfk.wav', text: 'And so my fellow Americans, ask not what your country can do for you, ask what you can do for your country.' }];
  // The English test split is too large for the rows API, hence its validation split.
  for (const [config, lang, split] of [['en_us', 'en', 'validation'], ['nl_nl', 'nl', 'test']]) {
    const url = `https://datasets-server.huggingface.co/rows?dataset=google/fleurs&config=${config}&split=${split}&offset=0&length=5`;
    const { rows } = await (await get(url)).json();
    for (const [i, { row }] of rows.entries()) {
      const file = `fleurs-${config}-${i}.wav`;
      await download(row.audio[0].src, join(SAMPLES, file));
      clips.push({ name: `${config}-${i}`, lang, file, text: row.raw_transcription });
    }
  }
  writeFileSync(join(SAMPLES, 'clips.json'), JSON.stringify(clips, null, 2));
}

function artifacts(runId) {
  rmSync(CI, { recursive: true, force: true });
  mkdirSync(CI, { recursive: true });
  execFileSync('gh', ['run', 'download', runId, '--repo', 'AnthonyJCampbell/Fluister', '--dir', CI], { stdio: 'inherit' });
  // whisper looks for ggml-<model>-encoder-openvino.xml/.bin next to the ggml model file.
  for (const [key, name] of Object.entries(ENCODERS)) {
    const dir = join(CI, `openvino-encoder-${name}`);
    if (!existsSync(dir)) continue;
    const stem = WHISPER_MODELS[key].replace(/\.bin$/, '').replace(/-q\d_\d$/, '');
    for (const file of readdirSync(dir)) {
      if (file.includes('encoder-openvino')) copyFileSync(join(dir, file), join(MODELS, file.replace(`ggml-${name}`, stem)));
    }
  }
}

mkdirSync(ROOT, { recursive: true });
await samples();
await cpuBuild();
await models();
if (process.argv[2]) artifacts(process.argv[2]);
console.log('fetch done');
