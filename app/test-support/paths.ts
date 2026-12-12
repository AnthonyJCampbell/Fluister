// Well-known folders, for tests and helpers.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DESKTOP_DIR = path.join(APP_DIR, 'packages', 'desktop');
export const FIXTURES_DIR = path.join(APP_DIR, 'fixtures');
export const RELEASE_DIR = path.join(DESKTOP_DIR, 'release');

/** The build:dir output's executable for this OS (keep in step with scripts/lib/packaged.mjs). */
export function packagedExePath(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return path.join(RELEASE_DIR, 'win-unpacked', 'Fluister.exe');
  if (platform === 'darwin') return path.join(RELEASE_DIR, 'mac', 'Fluister.app', 'Contents', 'MacOS', 'Fluister');
  return path.join(RELEASE_DIR, 'linux-unpacked', 'fluister');
}
