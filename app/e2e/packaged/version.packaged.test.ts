// SPEC §3.6: the version comes from app/package.json. app.getVersion() reads the package.json inside app.asar.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { APP_DIR, packagedExePath } from '../../test-support/paths';

/** Reads one top-level file out of an asar archive: a JSON index behind a 16-byte prefix, then the file bytes. */
function readFromAsar(archive: string, name: string): string {
  const asar = readFileSync(archive);
  const index = JSON.parse(asar.toString('utf8', 16, 16 + asar.readUInt32LE(12))) as {
    files: Record<string, { offset: string; size: number }>;
  };
  const entry = index.files[name]!;
  const start = 8 + asar.readUInt32LE(4) + Number(entry.offset);
  return asar.toString('utf8', start, start + entry.size);
}

it('the packaged app has the version of app/package.json', () => {
  const exeDir = path.dirname(packagedExePath());
  const resources =
    process.platform === 'darwin' ? path.join(exeDir, '..', 'Resources') : path.join(exeDir, 'resources');
  const packaged = JSON.parse(readFromAsar(path.join(resources, 'app.asar'), 'package.json')) as { version: string };
  const source = JSON.parse(readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')) as { version: string };
  expect(packaged.version).toBe(source.version);
});
