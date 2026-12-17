// Visual checks (SPEC §8.7, D37, S34): screenshots of the gallery, Welcome, Settings and the overlay against the
// baselines in e2e/visual/baselines/<screen>/<variant>.png. Compared only on the Windows CI runner (CI=true), where
// `npm run test:e2e` runs this config after the e2e suite; off CI `npm run test:visual` writes the screenshots to
// test-results/visual-local/ and compares nothing (e2e/visual/snap.ts). Selection is by this config, never `.skip`.
// To update baselines: npm run visual:accept -- <downloaded test-reports-e2e folder>.
import { defineConfig } from '@playwright/test';

const ci = process.env['CI'] === 'true';

export default defineConfig({
  testDir: 'e2e/visual',
  testMatch: '**/*.visual.ts',
  // One folder per screen; the name is the variant: baselines/settings/general-light.png.
  snapshotPathTemplate: '{testDir}/baselines/{arg}{ext}',
  // A missing baseline fails the run and leaves the actual image in the report; it is never written silently.
  updateSnapshots: 'none',
  forbidOnly: true,
  retries: ci ? 1 : 0,
  workers: ci ? 2 : 1,
  timeout: 60_000,
  globalTimeout: 5 * 60_000,
  expect: {
    timeout: 10_000,
    // THE tolerance (§8.7), the only one: anti-aliased pixels are already ignored by the comparison; on top of that a
    // pixel counts as changed when its colour moves by more than `threshold` (0–1, YIQ distance), and a picture may
    // have at most `maxDiffPixels` changed pixels. A 1-pixel border is hundreds of pixels; moving the accent one
    // step along the Fluent brand ramp (#0F6CBD → #115EA3) is a distance of about 0.056.
    toHaveScreenshot: { threshold: 0.05, maxDiffPixels: 8, animations: 'disabled', caret: 'hide', scale: 'css' },
  },
  // CI uploads test-results/ and playwright-report/ as `test-reports-e2e` when the stage fails: actual, expected and
  // diff images land in test-results/visual/, next to the e2e suite's results.
  reporter: ci ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/visual' }]] : 'list',
  use: { trace: ci ? 'on-first-retry' : 'off' },
  outputDir: 'test-results/visual',
});
