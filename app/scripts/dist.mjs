// npm run dist: the NSIS installer (SPEC §8.1, §9, S21): packages/desktop/release/Fluister-Setup-<version>.exe.
// Order: licence data check, `build`, then electron-builder --win nsis (S15's afterPack bundles the engine and models).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { APP_DIR, DESKTOP_DIR, runBin, runNode, runScript } from './lib/run.mjs';

const stale = runNode([path.join(APP_DIR, 'scripts', 'licences.mjs'), '--check']);
if (stale !== 0) process.exit(stale);
const built = runScript('build');
if (built !== 0) process.exit(built);
const { version } = JSON.parse(readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
process.exit(
  runBin('electron-builder', ['--win', 'nsis', `--config.extraMetadata.version=${version}`, '--publish', 'never'], {
    cwd: DESKTOP_DIR,
    env: { CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
  }),
);
