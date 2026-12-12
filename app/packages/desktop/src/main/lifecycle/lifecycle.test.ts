// S16: start-up purge of the audio folder (§2.3, §4.11) and the file locations of §3.6.
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { purgeAudioFolder } from './audio-folder';
import { devCacheDir, fluisterPaths } from './paths';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fluister-audio-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('purgeAudioFolder', () => {
  it('empties the folder, dictation folders and loose files alike, and keeps it', async () => {
    await mkdir(path.join(dir, 'd1'));
    await writeFile(path.join(dir, 'd1', 'segment-0.wav'), 'RIFF');
    await writeFile(path.join(dir, 'stray.wav'), 'RIFF');
    expect(await purgeAudioFolder(dir)).toEqual({ removed: 2, failed: 0 });
    expect(await readdir(dir)).toEqual([]);
  });

  it('creates a missing folder and never throws', async () => {
    const missing = path.join(dir, 'audio');
    expect(await purgeAudioFolder(missing)).toEqual({ removed: 0, failed: 0 });
    expect(existsSync(missing)).toBe(true);
  });
});

describe('fluisterPaths (§3.6)', () => {
  const common = {
    userData: 'C:\\Users\\u\\AppData\\Roaming\\Fluister',
    resourcesPath: 'C:\\app\\resources',
    homeDir: 'C:\\Users\\u',
  };
  const env = { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' };

  it('packaged: settings in userData/v2, models and audio under LOCALAPPDATA, built-in models in resources', () => {
    const p = fluisterPaths({ ...common, isPackaged: true, env, testRoot: null });
    expect(p.userDataV2).toBe(path.join(common.userData, 'v2'));
    expect(p.modelsDir).toBe(path.join(env.LOCALAPPDATA, 'Fluister', 'models'));
    expect(p.audioDir).toBe(path.join(env.LOCALAPPDATA, 'Fluister', 'audio'));
    expect(p.builtInModelsDir).toBe(path.join(common.resourcesPath, 'models'));
  });

  it('dev run: built-in models come from the dev cache (§3.2)', () => {
    const p = fluisterPaths({ ...common, isPackaged: false, env, testRoot: null });
    expect(p.builtInModelsDir).toBe(path.join(env.LOCALAPPDATA, 'Fluister-dev', 'cache', 'models'));
    expect(devCacheDir({ FLUISTER_DEV_CACHE: 'D:\\cache' }, 'x')).toBe('D:\\cache');
  });

  it('test mode: everything inside the test root, no built-in models', () => {
    const root = path.join(dir, 'root');
    const p = fluisterPaths({
      ...common,
      userData: path.join(root, 'userData'),
      isPackaged: false,
      env,
      testRoot: root,
    });
    for (const f of [p.userDataV2, p.modelsDir, p.audioDir])
      expect(path.relative(root, f).startsWith('..')).toBe(false);
    expect(p.builtInModelsDir).toBeNull();
  });
});
