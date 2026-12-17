// SPEC §8.7: the Settings › Models page (§5.4, S20), from its own harness (a real model store against a local test
// server): the catalogue in light, dark and high contrast, and a download held at exactly 50 %.
// Baselines: baselines/settings/models-<theme>.png and baselines/settings/models-downloading-light.png.
import { expect, test } from '@playwright/test';
import { models as t } from '../../packages/core/src/strings/models';
import { settings as st } from '../../packages/core/src/strings/settings';
import { launchHarness, type Launched } from './launch';
import { THEMES, VIEWPORT, setTheme, snap } from './snap';

let s: Launched;

test.beforeAll(async () => {
  s = await launchHarness('models');
  await s.page.setViewportSize(VIEWPORT.settings);
  await expect(s.page.getByRole('heading', { level: 1 })).toHaveText(st.pages.models);
  await expect(s.page.getByRole('group', { name: 'Tiny', exact: true })).toContainText(t.labels.notDownloaded);
  await s.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
});

test.afterAll(async () => {
  await s?.close();
});

for (const theme of THEMES) {
  test(`settings models, ${theme}`, async () => {
    await setTheme(s.page, theme);
    await snap(s.page, 'settings', `models-${theme}`);
  });
}

test('settings models, a download at 50 %, light', async () => {
  await setTheme(s.page, 'light');
  // The server sends exactly half of the file and then waits, so the row stays at 50 % for the picture.
  await s.page.getByRole('button', { name: `${t.actions.download} Small`, exact: true }).click();
  await s.call('progress', 'small', 0.5);
  const row = s.page.getByRole('group', { name: 'Small', exact: true });
  await expect(row).toContainText('50%');
  await expect(row).toContainText('2 MB of 4 MB');
  await s.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await snap(s.page, 'settings', 'models-downloading-light');
});
