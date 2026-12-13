// S23 Done when: the paste method and delay rows of the Text page change the stored setting. Same harness as
// settings.e2e.ts: the in-memory store sits behind the real window, IPC and preload; each test reads it back.
import { expect, test } from '@playwright/test';
import { settings as t } from '../../packages/core/src/strings/settings';
import { pasteStrings as p } from '../../packages/desktop/src/settings/pages/text/strings';
import { launchSettings, type LaunchedSettings } from './launch';

let s: LaunchedSettings;
test.beforeEach(async () => {
  s = await launchSettings();
});
test.afterEach(async () => {
  await s.close();
});

const stored = () => s.call('settings');

test('Text: the paste method is stored, the warning and the delay slider follow it', async () => {
  await s.page.getByRole('navigation').getByRole('button', { name: t.pages.text, exact: true }).click();
  const method = s.page.getByRole('combobox', { name: p.method });
  const slider = s.page.getByRole('slider', { name: p.delay });
  const warning = s.page.getByText(p.typeWarning);

  await expect(slider).toBeVisible();
  await expect(warning).toHaveCount(0);

  await method.selectOption({ label: p.methods.type });
  await expect.poll(async () => (await stored()).paste.method).toBe('type');
  await expect(warning).toBeVisible();
  await expect(slider).toHaveCount(0);

  await method.selectOption({ label: p.methods.clipboard });
  await expect.poll(async () => (await stored()).paste.method).toBe('clipboard');
  await expect(warning).toHaveCount(0);
  await expect(slider).toBeVisible();

  const before = (await stored()).paste.restoreDelayMs;
  await slider.focus();
  await slider.press('ArrowRight');
  await expect.poll(async () => (await stored()).paste.restoreDelayMs).toBeGreaterThan(before);

  await method.selectOption({ label: p.methods.copyOnly });
  await expect.poll(async () => (await stored()).paste.method).toBe('copyOnly');
  await expect(slider).toHaveCount(0);
  await expect(warning).toHaveCount(0);
});
