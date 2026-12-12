// npm run test:e2e (SPEC §8.2): Playwright _electron against the built app in test mode. Builds first.
import { runBin, runScript } from './lib/run.mjs';

const built = runScript('build');
if (built !== 0) process.exit(built);
process.exit(
  runBin('@playwright/test', ['test', '--config', 'playwright.config.ts', ...process.argv.slice(2)], {
    name: 'playwright',
  }),
);
