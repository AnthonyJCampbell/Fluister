// SPEC §8.7: each Settings page (§5.4) with the fakes' fixed data, in light; General also in dark and high contrast.
// The Models page has its own harness: models.visual.ts. Baselines: baselines/settings/<page>-<theme>.png.
import { expect, test } from '@playwright/test';
import type { HistoryEntry } from '../../packages/core/src/contracts/history';
import { settings as t } from '../../packages/core/src/strings/settings';
import { launchHarness, type Launched } from './launch';
import { VIEWPORT, setTheme, snap, type Theme } from './snap';

/** Two dictations at fixed times; the page shows each time relative to today, so the time line is masked. */
const HISTORY: HistoryEntry[] = [
  {
    id: 'visual-1',
    time: Date.UTC(2026, 10, 2, 9, 30),
    text: 'Please send the quarterly report to Maria before Friday, thanks.',
    durationMs: 5_000,
    language: 'en',
    model: 'parakeet',
    outcome: 'pasted',
  },
  {
    id: 'visual-2',
    time: Date.UTC(2026, 10, 3, 14, 5),
    text: 'Ik heb één idee voor het café, en twee ideeën voor de demo.',
    durationMs: 6_000,
    language: 'nl',
    model: 'parakeet',
    outcome: 'copied',
  },
];

type Page = 'general' | 'speech' | 'microphone' | 'text' | 'history' | 'about';
const SHOTS: [Page, Theme][] = [
  ['general', 'light'],
  ['general', 'dark'],
  ['general', 'contrast'],
  ['speech', 'light'],
  ['microphone', 'light'],
  ['text', 'light'],
  ['history', 'light'],
  ['about', 'light'],
];

let s: Launched;

test.beforeAll(async () => {
  s = await launchHarness('settings');
  await s.page.setViewportSize(VIEWPORT.settings);
  await expect(s.page.getByRole('heading', { level: 1 })).toHaveText(t.pages.general);
  // Oldest first: addHistory puts each new entry on top.
  for (const entry of HISTORY) await s.call('addHistory', entry);
});

test.afterAll(async () => {
  await s?.close();
});

for (const [page, theme] of SHOTS) {
  test(`settings ${page}, ${theme}`, async () => {
    await s.call('show', page);
    await expect(s.page.getByRole('heading', { level: 1 })).toHaveText(t.pages[page]);
    if (page === 'history') await expect(s.page.getByText(HISTORY[0]!.text)).toBeVisible();
    if (page === 'about') await expect(s.page.getByTestId('version')).not.toBeEmpty();
    await setTheme(s.page, theme);
    // Navigation moves the focus to the h1 (§5.4); the picture shows the page, not the focus ring.
    await s.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const mask =
      page === 'history'
        ? [s.page.getByText(/ · \d+:\d\d · /)]
        : page === 'about'
          ? [s.page.getByTestId('version'), s.page.getByTestId('commit')]
          : [];
    await snap(s.page, 'settings', `${page}-${theme}`, { mask });
  });
}
