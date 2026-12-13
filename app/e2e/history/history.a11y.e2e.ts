// S22 Done when: axe finds nothing on the History page with entries, and on its Clear all confirmation, in light, dark and forced colours. The empty page is not scanned.
import { expect, test } from '@playwright/test';
import { history as t } from '../../packages/core/src/strings/history';
import { axeViolations } from '../gallery/axe';
import { entry, launchHistory, type LaunchedHistory } from './launch';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
let h: LaunchedHistory;
test.beforeAll(async () => {
  h = await launchHistory([entry(1, 'Hello world'), entry(2, 'goede morgen', { outcome: 'copied' })]);
});
test.afterAll(async () => {
  await h.close();
});

const modes = [
  { name: 'light', media: { colorScheme: 'light', forcedColors: 'none' } },
  { name: 'dark', media: { colorScheme: 'dark', forcedColors: 'none' } },
  { name: 'forced colours', media: { colorScheme: 'light', forcedColors: 'active' } },
] as const;

for (const mode of modes) {
  test(`${mode.name}: zero axe violations, list and confirmation dialog`, async () => {
    await h.page.emulateMedia(mode.media);
    await expect(h.page.getByRole('heading', { level: 1 })).toHaveText(t.pageTitle);
    expect((await axeViolations(h.page, TAGS)).map((v) => `${v.id}: ${v.targets.join(' | ')}`)).toEqual([]);
    await h.page.getByRole('button', { name: t.clearAll }).click();
    await expect(h.page.getByRole('alertdialog')).toBeVisible();
    expect((await axeViolations(h.page, TAGS)).map((v) => `dialog ${v.id}: ${v.targets.join(' | ')}`)).toEqual([]);
    await h.page.getByRole('button', { name: t.cancel }).click();
    await expect(h.page.getByRole('alertdialog')).toHaveCount(0);
  });
}
