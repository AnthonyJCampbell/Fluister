// npm run test:packaged (SPEC §8.2): tests against the build:dir output (fuses; S15/S16 add smoke and hook gate).
import { existsSync } from 'node:fs';
import { runBin } from './lib/run.mjs';
import { packagedExePath } from './lib/packaged.mjs';

const exe = packagedExePath();
if (!existsSync(exe)) {
  console.error(`No packaged app at ${exe}. Run npm run build:dir first.`);
  process.exit(1);
}
process.exit(runBin('vitest', ['run', '--project', 'packaged', ...process.argv.slice(2)]));
