// Where build:dir puts the packaged app (electron-builder --dir, packages/desktop/electron-builder.yml).
import path from 'node:path';
import { DESKTOP_DIR } from './run.mjs';

export const RELEASE_DIR = path.join(DESKTOP_DIR, 'release');

export function unpackedDir(platform = process.platform) {
  if (platform === 'win32') return path.join(RELEASE_DIR, 'win-unpacked');
  if (platform === 'darwin') return path.join(RELEASE_DIR, 'mac');
  return path.join(RELEASE_DIR, 'linux-unpacked');
}

export function packagedExePath(platform = process.platform) {
  if (platform === 'win32') return path.join(unpackedDir(platform), 'Fluister.exe');
  if (platform === 'darwin') return path.join(unpackedDir(platform), 'Fluister.app', 'Contents', 'MacOS', 'Fluister');
  return path.join(unpackedDir(platform), 'fluister');
}
