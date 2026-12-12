// S10b Done when: Tab reaches every interactive control in the gallery, and each shows an outline or ring that its
// unfocused state lacks, in light, dark and forced colours; the confirm dialog traps focus and Esc closes it.
// "Shows a ring" is measured as pixels: the control and a margin around it are captured focused and blurred, and the
// two must differ. That covers outlines, box-shadows and pseudo-element rings alike.
import { expect, test, type Page } from '@playwright/test';
import { SHELL_HOOK_KEY } from '../../packages/desktop/src/main/test-mode';
import { launchApp, type LaunchedApp } from '../../test-support/electron';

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

const INTERACTIVE =
  'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]), [role="switch"], [role="radio"]';

async function settle(): Promise<void> {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
}

/** Every visible, enabled interactive element in the page (Tabster's dummy sentinels excluded). */
async function expectedStops(): Promise<number> {
  return page.evaluate((sel) => {
    return Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((el) => {
      if (el.hasAttribute('data-tabster-dummy') || el.hasAttribute('disabled')) return false;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.display !== 'none' && (r.width > 0 || r.height > 0 || el.matches('input'));
    }).length;
  }, INTERACTIVE);
}

async function rectOfFocused(): Promise<{ x: number; y: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    // Radios and switches hide the real input; the ring is drawn on the visible wrapper.
    const box = el.getBoundingClientRect().width > 4 ? el : (el.parentElement ?? el);
    const r = box.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
}

async function tabThroughAndCheckRings(): Promise<void> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  const want = await expectedStops();
  expect(want).toBeGreaterThan(5);
  const seen = new Set<string>();
  const missing: string[] = [];
  for (let i = 0; i < want + 3; i++) {
    await page.keyboard.press('Tab');
    await settle();
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      if (el === document.body || el.hasAttribute('data-tabster-dummy')) return null;
      el.scrollIntoView({ block: 'center' });
      return {
        id: `${el.tagName}|${el.getAttribute('role') ?? ''}|${el.getAttribute('aria-labelledby') ?? el.textContent ?? ''}|${el.id}`,
        marked: el.hasAttribute('data-fui-focus-visible') || el.closest('[data-fui-focus-visible]') !== null,
      };
    });
    if (info === null) continue;
    if (seen.has(info.id)) break; // wrapped around
    seen.add(info.id);
    const r = await rectOfFocused();
    const m = 8;
    const clip = {
      x: Math.max(0, r.x - m),
      y: Math.max(0, r.y - m),
      width: r.width + 2 * m,
      height: r.height + 2 * m,
    };
    const focused = await page.screenshot({ clip });
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await settle();
    const blurred = await page.screenshot({ clip });
    if (focused.equals(blurred)) missing.push(info.id);
    // Put focus back (keyboard modality is kept), so the next Tab continues from here.
    await page.evaluate(
      (id) => {
        const el = Array.from(document.querySelectorAll<HTMLElement>('*')).find(
          (e) =>
            `${e.tagName}|${e.getAttribute('role') ?? ''}|${e.getAttribute('aria-labelledby') ?? e.textContent ?? ''}|${e.id}` ===
              id && e.matches('a[href], button, input, select, textarea, [tabindex]'),
        );
        el?.focus();
      },
      info.id,
    );
  }
  expect(seen.size).toBeGreaterThanOrEqual(want);
  expect(missing).toEqual([]);
}

for (const [name, scheme, forced, theme] of [
  ['light', 'light', 'none', 'light'],
  ['dark', 'dark', 'none', 'dark'],
  ['forced colours', 'dark', 'active', 'contrast'],
] as const) {
  test(`${name}: Tab reaches every control and each shows a focus ring`, async () => {
    await page.emulateMedia({ colorScheme: scheme, forcedColors: forced });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await tabThroughAndCheckRings();
  });
}

test('the confirm dialog traps focus and Esc closes it', async () => {
  await page.emulateMedia({ colorScheme: 'light', forcedColors: 'none' });
  await page.getByRole('button', { name: /^Delete model/ }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.closest('[role="alertdialog"]') !== null)).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
