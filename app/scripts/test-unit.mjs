// npm run test:unit (SPEC §8.2): core logic, parsers, adapters with fakes; with coverage thresholds for core.
import { runBin } from './lib/run.mjs';

process.exit(runBin('vitest', ['run', '--project', 'unit', '--coverage', ...process.argv.slice(2)]));
