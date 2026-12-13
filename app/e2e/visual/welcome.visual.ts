// SPEC §8.7: the Welcome window (§5.5) on first run, with the default choices, in light, dark and high contrast.
// Baselines: baselines/welcome/<theme>.png.
import { expect, test } from '@playwright/test';
import { welcome as t } from '../../packages/core/src/strings/welcome';
import { launchHarness, type Launched } from './launch';
import { THEMES, VIEWPORT, setTheme, snap } from './snap';

let w: Launched;

test.beforeAll(async () => {
  w = await launchHarness('welcome');
  await w.page.setViewportSize(VIEWPORT.welcome);
  await expect(w.page.getByRole('heading', { level: 1 })).toHaveText(t.title);
});

test.afterAll(async () => {
  await w?.close();
});

for (const theme of THEMES) {
  test(`welcome, ${theme}`, async () => {
    await setTheme(w.page, theme);
    await snap(w.page, 'welcome', theme);
  });
}
