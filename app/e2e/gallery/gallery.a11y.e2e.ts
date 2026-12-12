// S10 Done when: the gallery has zero axe violations (WCAG 2.0/2.1/2.2 A and AA) in light, dark and forced colours,
// and its confirm dialog works by keyboard.
import { expect, test, type Page } from '@playwright/test';
import { tokens } from '../../packages/desktop/src/ui/tokens';
import { axeViolations } from './axe';
import { SHELL_HOOK_KEY } from '../../packages/desktop/src/main/test-mode';
import { launchApp, type LaunchedApp } from '../../test-support/electron';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

let launched: LaunchedApp;
let page: Page;

test.beforeAll(async () => {
  launched = await launchApp();
  const opened = await launched.app.evaluate(
    async (_e, key) =>
      (globalThis as unknown as Record<string, { openWindow(kind: string): Promise<{ url: string }> }>)[
        key
      ]!.openWindow('gallery'),
    SHELL_HOOK_KEY,
  );
  page = launched.app.windows().find((w) => w.url() === opened.url)!;
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
});

test.afterAll(async () => {
  await launched?.close();
});

async function violations(): Promise<string[]> {
  const found = await axeViolations(page, TAGS);
  return found.map((v) => `${v.id}: ${v.targets.join(' | ')}`);
}

// Guards against a false pass: under our CSP an unstyled page has no contrast problems either.
test('the page is styled and the CSP blocks nothing', async () => {
  const blocked: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy/.test(m.text())) blocked.push(m.text());
  });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  expect(
    await page
      .locator('h1')
      .first()
      .evaluate((h) => getComputedStyle(h).fontSize),
  ).toBe('28px');
  const accent = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--colorBrandBackground'),
  );
  expect(accent.trim().toLowerCase()).toBe(tokens.accent);
  expect(blocked).toEqual([]);
});

test('light theme: zero axe violations', async () => {
  await page.emulateMedia({ colorScheme: 'light', forcedColors: 'none' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await violations()).toEqual([]);
});

test('dark theme: zero axe violations', async () => {
  await page.emulateMedia({ colorScheme: 'dark', forcedColors: 'none' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await violations()).toEqual([]);
});

test('forced colours: zero axe violations', async () => {
  await page.emulateMedia({ colorScheme: 'dark', forcedColors: 'active' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast');
  expect(await violations()).toEqual([]);
});

test('page is English and every window has the app CSP page url', async () => {
  expect(await page.locator('html').getAttribute('lang')).toBe('en');
  expect(page.url()).toMatch(/^app:\/\/fluister\/gallery\//);
});

test('confirm dialog opens, traps focus and closes with Esc', async () => {
  await page.emulateMedia({ colorScheme: 'light', forcedColors: 'none' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: /^Delete model/ }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  expect(await violations()).toEqual([]);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.closest('[role="alertdialog"]') !== null)).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('dialog-answer')).toContainText('keep');
});
