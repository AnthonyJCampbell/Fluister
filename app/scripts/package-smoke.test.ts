// Unit tests for the build:dir afterPack hook (S15): what it copies from the dev cache, and what makes it fail.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  builtInEntries,
  bundleEngine,
  bundleModels,
  checkNatives,
  defaultModelId,
  resourcesDir,
} from './package-smoke.mjs';

let dir: string;
let cache: string;
let resources: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fluister-package-smoke-'));
  cache = path.join(dir, 'cache');
  resources = path.join(dir, 'out', 'resources');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const FILES = ['whisper-server.exe', 'whisper-cli.exe', 'ggml.dll', 'ggml-cpu-x64.dll'];
const tar =
  process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

/** Builds a real zip (bsdtar, as the hook unpacks it) of `Release/` in the dev cache; returns the pin. */
async function engineZipInCache(files = FILES) {
  const src = path.join(dir, 'src');
  await mkdir(path.join(src, 'Release', 'sub'), { recursive: true });
  for (const f of files) await writeFile(path.join(src, 'Release', f), f);
  await writeFile(path.join(src, 'Release', 'sub', 'x.txt'), 'x');
  const zip = path.join(cache, 'engine', 'b1', 'w.zip');
  await mkdir(path.dirname(zip), { recursive: true });
  const r = spawnSync(tar, ['-a', '-cf', zip, '-C', src, 'Release'], { shell: false });
  if (r.status !== 0) throw new Error(`could not build the test zip: ${String(r.stderr)}`);
  const bytes = await readFile(zip);
  return {
    tag: 'b1',
    variant: 'blas',
    folder: 'Release',
    asset: 'w.zip',
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

describe('defaultModelId', () => {
  it('reads speech.model from the settings defaults', async () => {
    expect(await defaultModelId()).toBe('parakeet-tdt-0.6b-v3-int8');
  });

  it('fails when there is no speech.model', async () => {
    const f = path.join(dir, 'defaults.ts');
    await writeFile(f, "export const d = { speech: { language: 'en' } };");
    await expect(defaultModelId(f)).rejects.toThrow(/speech\.model/);
  });
});

describe('builtInEntries', () => {
  const catalog = [
    { id: 'm', engine: 'parakeet', files: [] },
    { id: 'v', engine: 'vad', files: [] },
    { id: 'w', engine: 'whisper', files: [] },
  ];
  it('is the default model and the VAD model', () => {
    expect(builtInEntries(catalog, 'm').map((e: { id: string }) => e.id)).toEqual(['m', 'v']);
  });
  it('fails for a default model that is not in the catalogue', () => {
    expect(() => builtInEntries(catalog, 'nope')).toThrow(/nope/);
  });
});

it('resourcesDir is appOutDir/resources on Windows and inside the .app on macOS', () => {
  expect(resourcesDir('o', 'win32', 'Fluister')).toBe(path.join('o', 'resources'));
  expect(resourcesDir('o', 'darwin', 'Fluister')).toBe(path.join('o', 'Fluister.app', 'Contents', 'Resources'));
});

describe('bundleEngine', () => {
  const sorted = ['ggml-cpu-x64.dll', 'ggml.dll', 'sub', 'whisper-cli.exe', 'whisper-server.exe'];

  it('ships the zip contents, subfolders included, with no fetch marker', async () => {
    const pin = await engineZipInCache();
    await bundleEngine(resources, { pin, cache });
    const to = path.join(resources, 'whisper');
    expect(readdirSync(to).sort()).toEqual(sorted);
    expect(await readFile(path.join(to, 'sub', 'x.txt'), 'utf8')).toBe('x');
  });

  it('ignores a tampered or extended unpacked dev-cache folder', async () => {
    const pin = await engineZipInCache();
    const unpacked = path.join(cache, 'engine', 'b1', 'blas', 'Release');
    await mkdir(unpacked, { recursive: true });
    await writeFile(path.join(unpacked, 'whisper-server.exe'), 'TAMPERED');
    await writeFile(path.join(unpacked, 'evil.dll'), 'evil');
    await writeFile(path.join(unpacked, '.fluister-sha256'), `${pin.sha256}\n`);
    await bundleEngine(resources, { pin, cache });
    const to = path.join(resources, 'whisper');
    expect(readdirSync(to).sort()).toEqual(sorted);
    expect(await readFile(path.join(to, 'whisper-server.exe'), 'utf8')).toBe('whisper-server.exe');
  });

  it('fails when the zip does not match the pinned hash', async () => {
    const pin = await engineZipInCache();
    await expect(bundleEngine(resources, { pin: { ...pin, sha256: 'b'.repeat(64) }, cache })).rejects.toThrow(
      /not the pinned.*fetch:engine/,
    );
    expect(existsSync(path.join(resources, 'whisper'))).toBe(false);
  });

  it('fails when the zip does not match the pinned size', async () => {
    const pin = await engineZipInCache();
    await expect(bundleEngine(resources, { pin: { ...pin, size: pin.size + 1 }, cache })).rejects.toThrow(
      /not the pinned/,
    );
  });

  it('fails when the zip is missing', async () => {
    const pin = { tag: 'b1', variant: 'blas', folder: 'Release', asset: 'w.zip', size: 1, sha256: 'a'.repeat(64) };
    await expect(bundleEngine(resources, { pin, cache })).rejects.toThrow(/fetch:engine/);
  });

  it('fails when the zip has no whisper-cli.exe', async () => {
    const pin = await engineZipInCache(['whisper-server.exe']);
    await expect(bundleEngine(resources, { pin, cache })).rejects.toThrow(/whisper-cli\.exe/);
  });
});

describe('bundleModels', () => {
  const entry = { id: 'm', files: [{ name: 'a.onnx', sha256: sha('model'), size: 5 }] };

  it('copies a model whose files match the catalogue to models/<id>/', async () => {
    await mkdir(path.join(cache, 'models', 'm'), { recursive: true });
    await writeFile(path.join(cache, 'models', 'm', 'a.onnx'), 'model');
    await bundleModels(resources, { entries: [entry], cache });
    expect(await readFile(path.join(resources, 'models', 'm', 'a.onnx'), 'utf8')).toBe('model');
  });

  it('fails on a file that does not match its hash', async () => {
    await mkdir(path.join(cache, 'models', 'm'), { recursive: true });
    await writeFile(path.join(cache, 'models', 'm', 'a.onnx'), 'MODEL');
    await expect(bundleModels(resources, { entries: [entry], cache })).rejects.toThrow(/does not match/);
  });

  it('fails on a missing file', async () => {
    await expect(bundleModels(resources, { entries: [entry], cache })).rejects.toThrow(/fetch:models/);
  });
});

describe('checkNatives', () => {
  it('fails when sherpa-onnx was not unpacked from the asar', () => {
    expect(() => checkNatives(resources)).toThrow(/sherpa-onnx\.node/);
  });

  it('passes when the native module and its DLLs are unpacked', async () => {
    const d = path.join(resources, 'app.asar.unpacked', 'node_modules', 'sherpa-onnx-win-x64');
    await mkdir(d, { recursive: true });
    for (const f of ['sherpa-onnx.node', 'sherpa-onnx-c-api.dll', 'onnxruntime.dll'])
      await writeFile(path.join(d, f), '');
    expect(() => checkNatives(resources)).not.toThrow();
  });
});
