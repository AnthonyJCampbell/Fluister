// npm run test:local (SPEC §8.2): real shortcut, paste and microphone on this laptop; opt-in, never in CI.
// Each test first proves the environment works, or reports ENVIRONMENT-SKIPPED (never passes silently).
import { runBin } from './lib/run.mjs';

process.exit(runBin('vitest', ['run', '--project', 'local', '--passWithNoTests', ...process.argv.slice(2)]));
