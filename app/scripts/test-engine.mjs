// npm run test:engine (SPEC §8.2): real engines on fixtures, with the engine and models from the dev cache.
import { runBin } from './lib/run.mjs';

process.exit(runBin('vitest', ['run', '--project', 'engine', '--passWithNoTests', ...process.argv.slice(2)]));
