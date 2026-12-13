// electron-builder afterPack hook (packages/desktop/electron-builder.yml), run by `npm run build:dir` (SPEC §9, S15).
// Puts what the packaged app needs to dictate into <resources>, copied from the dev cache (§3.2), and fails the build
// when anything is missing or does not match its pin:
//   <resources>/whisper/              the whole pinned whisper.cpp release folder, unmodified (§3.6, §4.4.3), unpacked
//                                     fresh from the cached zip after its size and SHA-256 match binary.json; the
//                                     unpacked dev-cache folder is not trusted.
//   <resources>/models/<id>/<file>    the default model (settings default `speech.model`) and the VAD model, each
//                                     file checked against app/models/catalog.json (SHA-256 and size).
// Then it checks that sherpa-onnx's native module and DLLs sit in app.asar.unpacked (asarUnpack, §9).
// The copy is done here rather than with `extraResources`, because the dev cache path depends on FLUISTER_DEV_CACHE
// and LOCALAPPDATA, and the engine folder on binary.json; a static YAML file can express neither (PR Spec questions).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readPin, sha256OfFile } from './fetch-engine.mjs';
import { devCacheDir } from './fetch-models.mjs';
import { APP_DIR } from './lib/run.mjs';

const DEFAULTS_TS = path.join(APP_DIR, 'packages', 'core', 'src', 'settings', 'defaults.ts');
const CATALOG_JSON = path.join(APP_DIR, 'models', 'catalog.json');
/** Files the packaged app loads from app.asar.unpacked (Windows, sherpa-onnx-node's prebuilt win-x64 package). */
const WIN_NATIVES = ['sherpa-onnx.node', 'sherpa-onnx-c-api.dll', 'onnxruntime.dll'];

/** `speech.model` in the settings defaults: the one source of the default model's id. */
export async function defaultModelId(file = DEFAULTS_TS) {
  const text = await readFile(file, 'utf8');
  const m = /\bspeech\s*:\s*\{[^}]*?\bmodel\s*:\s*'([^']+)'/s.exec(text);
  if (m === null) throw new Error(`could not find speech.model in ${path.relative(APP_DIR, file)}`);
  return m[1];
}

/** The catalogue entries that ship built in: the default model and the VAD model. */
export function builtInEntries(catalog, modelId) {
  const model = catalog.find((e) => e.id === modelId);
  if (model === undefined) throw new Error(`the default model ${modelId} is not in models/catalog.json`);
  const vad = catalog.filter((e) => e.engine === 'vad');
  if (vad.length !== 1) throw new Error(`models/catalog.json must have exactly one VAD model, has ${vad.length}`);
  return [model, vad[0]];
}

/** Where <resources> is inside electron-builder's appOutDir. */
export function resourcesDir(appOutDir, platform, productFilename) {
  if (platform === 'darwin' || platform === 'mas') {
    return path.join(appOutDir, `${productFilename}.app`, 'Contents', 'Resources');
  }
  return path.join(appOutDir, 'resources');
}

/** Copies every file and folder in `from` to `to`. */
async function copyTree(from, to) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) await copyTree(src, dst);
    else if (entry.isFile()) await copyFile(src, dst);
    else throw new Error(`the engine folder holds ${entry.name}, which is neither a file nor a folder`);
  }
}

/** bsdtar reads zip files. On Windows the system's own tar.exe by absolute path (Git Bash's GNU tar cannot), as fetch-engine does. */
function tarBinary() {
  return process.platform === 'win32'
    ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';
}

/**
 * Ships the pinned release folder from the verified zip itself, not from the unpacked dev-cache folder (which anything
 * could have changed after fetch:engine): the zip is checked against binary.json's size and SHA-256, unpacked into a
 * fresh temp folder, and that folder is what is copied.
 */
export async function bundleEngine(resources, { pin, cache }) {
  const zip = path.join(cache, 'engine', pin.tag, pin.asset);
  const size = await stat(zip).then(
    (s) => s.size,
    () => null,
  );
  if (size === null) throw new Error(`the engine zip is not in the dev cache (${zip}): run npm run fetch:engine`);
  if (size !== pin.size || (await sha256OfFile(zip)) !== pin.sha256) {
    throw new Error(
      `the engine zip in the dev cache is not the pinned ${pin.tag}/${pin.asset}: run npm run fetch:engine`,
    );
  }
  const tmp = await mkdtemp(path.join(tmpdir(), 'fluister-engine-'));
  try {
    const r = spawnSync(tarBinary(), ['-xf', zip, '-C', tmp], { stdio: 'inherit', shell: false });
    if (r.status !== 0) throw new Error('could not unpack the engine zip (tar)');
    const from = path.join(tmp, pin.folder);
    for (const f of ['whisper-server.exe', 'whisper-cli.exe']) {
      if (!existsSync(path.join(from, f))) throw new Error(`the engine zip has no ${pin.folder}/${f}`);
    }
    const to = path.join(resources, 'whisper');
    await rm(to, { recursive: true, force: true });
    await copyTree(from, to);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  console.log(`  • engine   ${pin.tag}/${pin.variant}/${pin.folder} → resources/whisper`);
}

export async function bundleModels(resources, { entries, cache }) {
  for (const entry of entries) {
    const from = path.join(cache, 'models', entry.id);
    const to = path.join(resources, 'models', entry.id);
    await rm(to, { recursive: true, force: true });
    await mkdir(to, { recursive: true });
    for (const f of entry.files) {
      const src = path.join(from, f.name);
      const size = await stat(src).then(
        (s) => s.size,
        () => null,
      );
      if (size === null) throw new Error(`${entry.id}/${f.name} is not in the dev cache: run npm run fetch:models`);
      if (size !== f.size || (await sha256OfFile(src)) !== f.sha256) {
        throw new Error(`${entry.id}/${f.name} in the dev cache does not match models/catalog.json`);
      }
      await copyFile(src, path.join(to, f.name));
    }
    console.log(`  • model    ${entry.id} → resources/models/${entry.id}`);
  }
}

export function checkNatives(resources) {
  const dir = path.join(resources, 'app.asar.unpacked', 'node_modules', 'sherpa-onnx-win-x64');
  const missing = WIN_NATIVES.filter((f) => !existsSync(path.join(dir, f)));
  if (missing.length > 0) throw new Error(`not unpacked from the asar: ${missing.join(', ')} (expected in ${dir})`);
}

/** electron-builder calls this after packing each platform, before fuses and signing. */
export default async function afterPack(context) {
  const platform = context.electronPlatformName;
  const resources = resourcesDir(context.appOutDir, platform, context.packager.appInfo.productFilename);
  if (platform !== 'win32') {
    // binary.json pins a Windows release and the natives are win-x64 only; macOS is S29.
    console.log(`  • package-smoke: nothing to bundle for ${platform}`);
    return;
  }
  const cache = devCacheDir();
  const catalog = JSON.parse(await readFile(CATALOG_JSON, 'utf8'));
  await bundleEngine(resources, { pin: await readPin(), cache });
  await bundleModels(resources, { entries: builtInEntries(catalog, await defaultModelId()), cache });
  checkNatives(resources);
}
