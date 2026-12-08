// Fixture loader (SPEC §8.3): public clips live in app/fixtures/audio/, private recordings outside the repository.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { FIXTURES_DIR } from './paths';

export const AUDIO_DIR = path.join(FIXTURES_DIR, 'audio');
export const ENVIRONMENT_SKIPPED = 'ENVIRONMENT-SKIPPED';

export interface Clip {
  id: string;
  file: string;
  private: boolean;
  language: 'en' | 'nl';
  source: string;
  licence: string;
  expectedText: string;
  maxWer: number;
}

export interface Manifest {
  version: number;
  clips: Clip[];
}

export function loadManifest(): Manifest {
  return JSON.parse(readFileSync(path.join(AUDIO_DIR, 'manifest.json'), 'utf8')) as Manifest;
}

export function getClip(id: string, manifest: Manifest = loadManifest()): Clip {
  const clip = manifest.clips.find((c) => c.id === id);
  if (!clip) throw new Error(`no fixture clip '${id}' in manifest.json`);
  return clip;
}

/** FLUISTER_PRIVATE_FIXTURES, else %USERPROFILE%\Documents\fluister-fixtures. */
export function privateFixturesDir(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const override = env['FLUISTER_PRIVATE_FIXTURES'];
  return override !== undefined && override !== '' ? override : path.join(homedir(), 'Documents', 'fluister-fixtures');
}

/** Absolute path of a clip's file, or null when a private clip is not on this machine. */
export function clipPath(clip: Clip, env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const file = path.join(clip.private ? privateFixturesDir(env) : AUDIO_DIR, clip.file);
  return existsSync(file) ? file : null;
}

/** Minimal test context: Vitest's TestContext fits. */
export interface SkippableContext {
  skip(note?: string): void;
}

/**
 * Returns the clip's path, or reports ENVIRONMENT-SKIPPED and skips the test when the file is absent.
 * Tests never pass silently without their fixture (SPEC §8.2, §8.3).
 */
export function requireClip(ctx: SkippableContext, id: string): string {
  const clip = getClip(id);
  const file = clipPath(clip);
  if (file === null) {
    const note = `${ENVIRONMENT_SKIPPED}: fixture '${clip.file}' not found`;
    console.warn(note);
    ctx.skip(note);
    throw new Error(note); // not reached: skip() throws
  }
  return file;
}
