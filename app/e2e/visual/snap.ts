// One screenshot of the visual checks (SPEC §8.7). On CI (CI=true) it is compared with
// e2e/visual/baselines/<screen>/<variant>.png using the one tolerance in playwright.visual.config.ts. Off CI nothing is
// compared: the picture is written to test-results/visual-local/<screen>/<variant>.png for a look, because fonts and
// graphics differ between machines and the baselines are the CI runner's.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';

export const COMPARE = process.env['CI'] === 'true';
/** Where playwright.visual.config.ts's snapshotPathTemplate puts baselines: baselines/<screen>/<variant>.png. */
const BASELINES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'baselines');
const LOCAL_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'test-results',
  'visual-local',
);

export type Theme = 'light' | 'dark' | 'contrast';
export const THEMES: readonly Theme[] = ['light', 'dark', 'contrast'];

/**
 * Fixed viewport per window, in CSS pixels at scale 1 (§8.7 "a fixed window size"): the content area of each window at
 * its default size on Windows 11 (outer size minus the frame: Settings 860 × 600 → 842 × 553), so a picture shows what
 * a user sees, whatever frame the CI runner draws.
 */
export const VIEWPORT = {
  gallery: { width: 942, height: 713 },
  settings: { width: 842, height: 553 },
  welcome: { width: 542, height: 633 },
} as const;

/** Light, dark or forced colours (high contrast), as the system would set them, with reduced motion. */
export async function setTheme(page: Page, theme: Theme): Promise<void> {
  await page.emulateMedia({
    colorScheme: theme === 'light' ? 'light' : 'dark',
    forcedColors: theme === 'contrast' ? 'active' : 'none',
    reducedMotion: 'reduce',
  });
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await settle(page);
}

/**
 * Moves the mouse off every control (a hover would depend on what the previous test clicked), then waits for fonts
 * and for running transitions to end, so the picture is the settled state.
 */
export async function settle(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  });
}

export interface SnapOptions {
  /** Parts that still change between runs (a time, a version), painted over. */
  mask?: Locator[];
  /** The whole scrollable page instead of the viewport (pages only). */
  fullPage?: boolean;
}

/**
 * Compares (CI) or writes (off CI) one screenshot named <screen>/<variant>.png.
 * On CI a missing baseline fails the test and leaves the picture where Playwright leaves the actual image of a
 * mismatch (test-results/visual/<test>/<screen>/<variant>-actual.png), so `visual:accept` reads both the same way.
 */
export async function snap(
  target: Page | Locator,
  screen: string,
  variant: string,
  opts: SnapOptions = {},
): Promise<void> {
  const mask = opts.mask ?? [];
  const isPage = 'goto' in target;
  const shoot = async (file: string): Promise<void> => {
    const common = { path: file, mask, animations: 'disabled', caret: 'hide', scale: 'css' } as const;
    if (isPage) await target.screenshot({ ...common, fullPage: opts.fullPage ?? false });
    else await target.screenshot(common);
  };
  if (!COMPARE) {
    await shoot(path.join(LOCAL_DIR, screen, `${variant}.png`));
    return;
  }
  if (!existsSync(path.join(BASELINES_DIR, screen, `${variant}.png`))) {
    await shoot(test.info().outputPath(screen, `${variant}-actual.png`));
    throw new Error(
      `No baseline ${screen}/${variant}.png yet. The actual image is in the test-reports-e2e artifact; ` +
        'accept it with npm run visual:accept -- <folder> (SPEC §8.7).',
    );
  }
  const name = [screen, `${variant}.png`];
  if (isPage) await expect(target).toHaveScreenshot(name, { mask, fullPage: opts.fullPage ?? false });
  else await expect(target).toHaveScreenshot(name, { mask });
}
