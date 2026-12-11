// .npmrc has strict-allow-scripts, so `npm ci` fails on any platform whose lockfile packages have an install script
// that allowScripts does not mention, including optional packages this machine never installs (fsevents on macOS).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { APP_DIR } from './paths';

const readJson = (file: string): unknown => JSON.parse(readFileSync(path.join(APP_DIR, file), 'utf8'));

it('allowScripts decides every package in the lockfile that has an install script', () => {
  const { allowScripts } = readJson('package.json') as { allowScripts: Record<string, boolean> };
  const { packages } = readJson('package-lock.json') as {
    packages: Record<string, { hasInstallScript?: boolean }>;
  };
  const undecided = Object.entries(packages)
    .filter(([, entry]) => entry.hasInstallScript)
    .map(([location]) => location.split('node_modules/').pop()!)
    .filter((name) => !(name in allowScripts));
  expect(undecided).toEqual([]);
});
