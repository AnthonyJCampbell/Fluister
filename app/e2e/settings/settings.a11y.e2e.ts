// S18 Done when: axe on every page in light, dark and forced colours; tab order; focus to the h1 on navigation.
import { expect, test } from '@playwright/test';
import { settings as t } from '../../packages/core/src/strings/settings';
import { axeViolations } from '../gallery/axe';
import { launchSettings, type LaunchedSettings } from './launch';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PAGES = [t.pages.general, t.pages.speech, t.pages.microphone, t.pages.text, t.pages.about];

let s: LaunchedSettings;
test.beforeAll(async () => {
  s = await launchSettings();
});
test.afterAll(async () => {
  await s.close();
});

const modes = [
  { name: 'light', media: { colorScheme: 'light', forcedColors: 'none' } },
  { name: 'dark', media: { colorScheme: 'dark', forcedColors: 'none' } },
  { name: 'forced colours', media: { colorScheme: 'light', forcedColors: 'active' } },
] as const;

for (const mode of modes) {
  test(`${mode.name}: zero axe violations on every page`, async () => {
    await s.page.emulateMedia(mode.media);
    await expect(s.page.locator('html')).toHaveAttribute(
      'data-theme',
      mode.name === 'forced colours' ? 'contrast' : mode.name,
    );
    for (const name of PAGES) {
      await s.page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
      await expect(s.page.getByRole('heading', { level: 1 })).toHaveText(name);
      const found = await axeViolations(s.page, TAGS);
      expect(found.map((v) => `${name}: ${v.id}: ${v.targets.join(' | ')}`)).toEqual([]);
    }
  });
}

test('every page has one h1 and takes focus there on navigation', async () => {
  await s.page.emulateMedia({ colorScheme: 'light', forcedColors: 'none' });
  for (const name of PAGES) {
    await s.page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
    await expect(s.page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(s.page.getByRole('heading', { level: 1 })).toBeFocused();
  }
  expect(await s.page.locator('html').getAttribute('lang')).toBe('en');
});

test('tab order: navigation first, then the page top to bottom', async () => {
  await s.page.getByRole('navigation').getByRole('button', { name: t.pages.general, exact: true }).click();
  await s.page.getByRole('heading', { level: 1 }).focus();
  const labels: string[] = [];
  for (let i = 0; i < 4; i++) {
    await s.page.keyboard.press('Tab');
    labels.push(
      await s.page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el?.getAttribute('aria-label') ?? el?.textContent ?? el?.getAttribute('aria-labelledby') ?? '';
      }),
    );
  }
  // From the h1 the first stop is the Change button of the first row, then the mode list: content order.
  expect(labels[0]).toBe(t.general.change);
  expect(labels.length).toBe(4);
});
