// Unit tests for the build:dir afterPack hook (S15): what it copies from the dev cache, and what makes it fail.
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
const pin = { tag: 'b1', variant: 'blas', folder: 'Release', asset: 'w.zip', sha256: 'a'.repeat(64) };

async function engineInCache(mark: string | null): Promise<string> {
  const from = path.join(cache, 'engine', 'b1', 'blas', 'Release');
  await mkdir(path.join(from, 'sub'), { recursive: true });
  for (const f of ['whisper-server.exe', 'whisper-cli.exe', 'ggml.dll', 'ggml-cpu-x64.dll'])
    await writeFile(path.join(from, f), f);
  await writeFile(path.join(from, 'sub', 'x.txt'), 'x');
  if (mark !== null) await writeFile(path.join(from, '.fluister-sha256'), `${mark}\n`);
  return from;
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
  it('copies the whole release folder, subfolders included, without the fetch marker', async () => {
    await engineInCache(pin.sha256);
    await bundleEngine(resources, { pin, cache });
    const to = path.join(resources, 'whisper');
    expect(readdirSync(to).sort()).toEqual([
      'ggml-cpu-x64.dll',
      'ggml.dll',
      'sub',
      'whisper-cli.exe',
      'whisper-server.exe',
    ]);
    expect(await readFile(path.join(to, 'sub', 'x.txt'), 'utf8')).toBe('x');
  });

  it('refuses an unpack of another pin', async () => {
    await engineInCache('b'.repeat(64));
    await expect(bundleEngine(resources, { pin, cache })).rejects.toThrow(/not the pinned/);
    expect(existsSync(path.join(resources, 'whisper'))).toBe(false);
  });

  it('refuses a folder fetch:engine did not verify', async () => {
    await engineInCache(null);
    await expect(bundleEngine(resources, { pin, cache })).rejects.toThrow(/fetch:engine/);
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
