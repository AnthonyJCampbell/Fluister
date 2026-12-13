// Test helpers for the real whisper.cpp: the pinned engine (app/engine/binary.json) and models in the dev cache
// (SPEC §3.2; `npm run fetch:engine`, `npm run fetch:models`). Only *.test.ts files import this.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { InstalledModel } from '@fluister/core/contracts/engine';
import { devCacheDir } from '../vad/engine-files.test-util';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

/** The unpacked release in the dev cache, or null when fetch:engine has not run. */
export function cachedEngineDir(): string | null {
  const pinFile = path.join(APP_DIR, 'engine', 'binary.json');
  if (!existsSync(pinFile)) return null;
  const pin = JSON.parse(readFileSync(pinFile, 'utf8')) as { tag: string; variant: string; folder: string };
  const dir = path.join(devCacheDir(), 'engine', pin.tag, pin.variant, pin.folder);
  return existsSync(path.join(dir, 'whisper-server.exe')) && existsSync(path.join(dir, 'whisper-cli.exe')) ? dir : null;
}

/** A catalogue whisper model in the dev cache (`<cache>/models/<id>/ggml-<id>.bin`), or null. */
export function cachedWhisperModel(id: string): { model: InstalledModel; file: string; root: string } | null {
  const root = path.join(devCacheDir(), 'models');
  const name = `ggml-${id}.bin`;
  const file = path.join(root, id, name);
  if (!existsSync(file)) return null;
  return { model: { id, engine: 'whisper', files: [`${id}/${name}`], builtIn: false }, file, root };
}
