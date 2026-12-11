// Runs axe-core inside an Electron window. @axe-core/playwright cannot be used here: it opens a second page to
// merge iframe results, and Electron does not support Target.createTarget. The gallery has no iframes, so running
// the engine in the page is equivalent. The source is evaluated over CDP, which the CSP does not apply to.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';

const source = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

export interface AxeViolation {
  id: string;
  targets: string[];
}

interface AxeResult {
  violations: { id: string; nodes: { target: unknown[] }[] }[];
}

/** Violations of the given axe tags, for the page as it is now. */
export async function axeViolations(page: Page, tags: string[]): Promise<AxeViolation[]> {
  // Theme switches animate (button background transitions); measure the settled colours, not a frame in between.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  await page.evaluate(source);
  return page.evaluate(async (runTags) => {
    const axe = (globalThis as unknown as { axe: { run(ctx: unknown, opts: object): Promise<AxeResult> } }).axe;
    // Fluent's focus manager (Tabster) puts aria-hidden, focusable <i data-tabster-dummy> sentinels around focus
    // groups and dialogs. They are invisible, take no text and only redirect focus; axe flags them as
    // aria-hidden-focus. Only those sentinels are excluded.
    const result = await axe.run({ include: [document], exclude: [['[data-tabster-dummy]']] } as never, {
      runOnly: { type: 'tag', values: runTags },
    });
    return result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target.join(' ')) }));
  }, tags);
}
