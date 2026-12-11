// npm run probe:electron  →  loads the models inside an Electron utilityProcess once (results/electron.json).
// The first run downloads the Electron binary into the dev cache.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { DEV_CACHE, SPIKE_DIR } from '../lib/paths.mjs';
import { jfkPath } from '../lib/samples.mjs';

process.env.electron_config_cache ??= join(DEV_CACHE, 'electron');
const electron = createRequire(import.meta.url)('electron'); // the path of electron.exe
const out = join(SPIKE_DIR, 'results', 'electron.json');
mkdirSync(join(SPIKE_DIR, 'results'), { recursive: true });
const run = spawnSync(electron, [join(SPIKE_DIR, 'electron', 'main.mjs'), await jfkPath(), out], { stdio: 'inherit', timeout: 180000 });
console.log(readFileSync(out, 'utf8'));
process.exit(run.status ?? 1);
