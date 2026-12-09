// npm run build:dir: `build`, then electron-builder --dir (SPEC §9): packages/desktop/release/win-unpacked/.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { APP_DIR, DESKTOP_DIR, runBin, runScript } from './lib/run.mjs';

const built = runScript('build');
if (built !== 0) process.exit(built);
// SPEC §3.6: app/package.json is the version source, not the desktop package's own field.
const { version } = JSON.parse(readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
// electron-builder finds electron-builder.yml in cwd by itself and merges the --config.* override into it.
process.exit(
  runBin('electron-builder', ['--dir', `--config.extraMetadata.version=${version}`, '--publish', 'never'], {
    cwd: DESKTOP_DIR,
    // No code signing yet, and no signing identity lookups on developer machines.
    env: { CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
  }),
);
