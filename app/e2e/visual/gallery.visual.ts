// SPEC §8.7: the gallery (every shared component and state, §5.1) in light, dark and high contrast, closed and with
// its confirm dialog open. Baselines: baselines/gallery/<theme>.png and baselines/gallery/dialog-<theme>.png.
import { expect, test, type Page } from '@playwright/test';
import { galleryText as t } from '../../packages/desktop/src/gallery/strings';
import { launchGallery } from './launch';
import { THEMES, VIEWPORT, setTheme, settle, snap } from './snap';

let close: () => Promise<void>;
let page: Page;

test.beforeAll(async () => {
  const launched = await launchGallery();
  close = launched.close;
  page = launched.page;
  await page.setViewportSize(VIEWPORT.gallery);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
});

test.afterAll(async () => {
  await close?.();
});

// Each picture starts from a freshly loaded gallery, so none depends on what an earlier test clicked ("Last answer").
test.beforeEach(async () => {
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
});

for (const theme of THEMES) {
  test(`gallery, ${theme}`, async () => {
    await setTheme(page, theme);
    await snap(page, 'gallery', theme, { fullPage: true });
  });

  test(`gallery with the confirm dialog open, ${theme}`, async () => {
    await setTheme(page, theme);
    await page.getByRole('button', { name: t.openDialog }).click();
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
    await expect(dialog).toBeVisible();
    await settle(page);
    await snap(page, 'gallery', `dialog-${theme}`);
  });
}
