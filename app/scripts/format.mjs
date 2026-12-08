// npm run format: rewrite files with Prettier.
import { runBin } from './lib/run.mjs';

process.exit(runBin('prettier', ['--write', '.']));
