// S17 Done when: the pill has zero axe violations in light, dark and forced colours, announces itself as a status,
// and has no animation under reduced motion.
import { expect, test } from '@playwright/test';
import type { OverlayRequest } from '../../packages/desktop/src/overlay/model';
import { axeViolations } from '../gallery/axe';
import { launchOverlay, type LaunchedOverlay } from './launch';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
// In this order: the first message arrives during the recording and shows under it, as a notice.
const VIEWS: OverlayRequest[] = [
  { kind: 'recording', elapsedMs: 0, language: 'nl' },
  { kind: 'message', code: 'cap_warning' },
  { kind: 'writing', percent: 40 },
  { kind: 'message', code: 'copied' },
  { kind: 'message', code: 'engine_failed' },
];

let overlay: LaunchedOverlay;

test.beforeAll(async () => {
  overlay = await launchOverlay();
});

test.afterAll(async () => {
  await overlay?.close();
});

for (const [theme, media] of [
  ['light', { colorScheme: 'light', forcedColors: 'none' }],
  ['dark', { colorScheme: 'dark', forcedColors: 'none' }],
  ['contrast', { colorScheme: 'dark', forcedColors: 'active' }],
] as const) {
  test(`${theme}: zero axe violations in every kind of status`, async () => {
    await overlay.page.emulateMedia(media);
    await expect(overlay.page.locator('html')).toHaveAttribute('data-theme', theme);
    for (const view of VIEWS) {
      await overlay.call('show', view);
      const notice = view.kind === 'message' && view.code === 'cap_warning';
      await expect(overlay.page.locator(`[data-kind="${notice ? 'recording' : view.kind}"]`)).toBeVisible();
      if (notice) await expect(overlay.page.getByText('Stops in 0:30')).toBeVisible();
      expect(await axeViolations(overlay.page, TAGS), JSON.stringify(view)).toEqual([]);
    }
  });
}

test('an English page with one status region, a 1 px solid border and a styled pill', async () => {
  await overlay.call('show', { kind: 'message', code: 'done' });
  await expect(overlay.page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(overlay.page.getByRole('status')).toHaveCount(1);
  const style = await overlay.page.locator('[data-kind]').evaluate((el) => {
    const s = getComputedStyle(el);
    return { width: s.borderTopWidth, style: s.borderTopStyle, radius: s.borderTopLeftRadius };
  });
  // At a fractional scale (125 %, 150 %) Chromium reports a 1 px border as one device pixel, e.g. 0.8px.
  expect(parseFloat(style.width)).toBeGreaterThan(0);
  expect(parseFloat(style.width)).toBeLessThanOrEqual(1);
  expect(style).toMatchObject({ style: 'solid', radius: '8px' });
});

test('no animation under reduced motion', async () => {
  await overlay.page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'none' });
  await overlay.call('show', { kind: 'recording', elapsedMs: 0, language: 'en' });
  await expect(overlay.page.locator('[data-kind="recording"]')).toBeVisible();
  expect(await overlay.page.evaluate(() => document.getAnimations().length)).toBe(0);
});
