// npm run test:e2e (SPEC §8.2): Playwright _electron against the built app in test mode. Builds first.
// On CI (CI=true) the visual checks (playwright.visual.config.ts, §8.7) run after the e2e suite, whatever its result,
// so one run shows both; locally they are left out, and this says so in one line.
import { runBin, runScript } from './lib/run.mjs';

const built = runScript('build');
if (built !== 0) process.exit(built);
const e2e = runBin('@playwright/test', ['test', '--config', 'playwright.config.ts', ...process.argv.slice(2)], {
  name: 'playwright',
});
if (process.env['CI'] !== 'true') {
  console.log(
    'Visual checks run on CI only (SPEC §8.7); `npm run test:visual` writes the screenshots to test-results/visual-local/ without comparing.',
  );
  process.exit(e2e);
}
const visual = runBin('@playwright/test', ['test', '--config', 'playwright.visual.config.ts'], { name: 'playwright' });
process.exit(e2e !== 0 ? e2e : visual);
