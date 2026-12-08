// npm run verify:core: for cloud sessions (SPEC §8.1). Windows CI runs the full verify.
import { runSteps } from './lib/run.mjs';

runSteps('verify:core', ['typecheck', 'lint', 'test-unit', 'test-contract']);
