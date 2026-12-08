// npm run test:contract (SPEC §8.2): the shared contract suites against the fakes and each real implementation.
import { runBin } from './lib/run.mjs';

process.exit(runBin('vitest', ['run', '--project', 'contract', ...process.argv.slice(2)]));
