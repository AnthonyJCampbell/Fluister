// npm run lint: ESLint (rules in eslint.config.mjs) and a Prettier check.
import { runBin } from './lib/run.mjs';

const eslint = runBin('eslint', ['--max-warnings', '0', '.']);
if (eslint !== 0) process.exit(eslint);
process.exit(runBin('prettier', ['--check', '.']));
