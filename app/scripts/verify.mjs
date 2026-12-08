// npm run verify: the definition of done (SPEC §8.1). Runs every step in order and stops at the first failure.
import { runSteps } from './lib/run.mjs';

runSteps('verify', [
  'typecheck',
  'lint',
  'test-unit',
  'test-contract',
  'test-e2e',
  'build-dir',
  'test-packaged',
]);
