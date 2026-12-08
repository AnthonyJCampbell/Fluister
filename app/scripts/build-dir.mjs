// npm run build:dir: `build`, then electron-builder --dir (SPEC §9): packages/desktop/release/win-unpacked/.
import { DESKTOP_DIR, runBin, runScript } from './lib/run.mjs';

const built = runScript('build');
if (built !== 0) process.exit(built);
process.exit(
  runBin('electron-builder', ['--dir', '--config', 'electron-builder.yml', '--publish', 'never'], {
    cwd: DESKTOP_DIR,
    // No code signing yet, and no signing identity lookups on developer machines.
    env: { CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
  }),
);
