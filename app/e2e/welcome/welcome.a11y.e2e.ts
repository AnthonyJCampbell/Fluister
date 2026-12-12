// S19 Done when: axe in light, dark and forced colours; one h1 with focus on it at load; tab order.
import { expect, test } from '@playwright/test';
import { welcome as t } from '../../packages/core/src/strings/welcome';
import { axeViolations } from '../gallery/axe';
import { launchWelcome, type LaunchedWelcome } from './launch';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

let w: LaunchedWelcome;
test.beforeAll(async () => {
  w = await launchWelcome();
});
test.afterAll(async () => {
  await w.close();
});

const modes = [
  { name: 'light', media: { colorScheme: 'light', forcedColors: 'none' } },
  { name: 'dark', media: { colorScheme: 'dark', forcedColors: 'none' } },
  { name: 'forced colours', media: { colorScheme: 'light', forcedColors: 'active' } },
] as const;

for (const mode of modes) {
  test(`${mode.name}: zero axe violations`, async () => {
    const page = w.page!;
    await page.emulateMedia(mode.media);
    await expect(page.locator('html')).toHaveAttribute(
      'data-theme',
      mode.name === 'forced colours' ? 'contrast' : mode.name,
    );
    const found = await axeViolations(page, TAGS);
    expect(found.map((v) => `${v.id}: ${v.targets.join(' | ')}`)).toEqual([]);
  });
}

test('one h1 with focus on it at load, and the tab order follows the page', async () => {
  const page = w.page!;
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  const order = [
    page.getByRole('combobox', { name: t.language }),
    page.getByRole('button', { name: t.change }),
    page.getByRole('textbox', { name: t.practice }),
    page.getByRole('switch', { name: t.launchAtLogin }),
    page.getByRole('button', { name: t.done }),
  ];
  for (const el of order) {
    await page.keyboard.press('Tab');
    await expect(el).toBeFocused();
  }
});
