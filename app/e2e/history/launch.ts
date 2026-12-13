// Launches the History harness (harness-main.ts) and gives tests a page and a way to call the harness.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import type { HistoryEntry, HistoryLimit } from '../../packages/core/src/contracts/history';

interface Harness {
  add(entry: HistoryEntry): Promise<void>;
  stored(): string[];
  copied(): string[];
  setClipboardBusy(busy: boolean): void;
  setAvailable(available: boolean): void;
  setLimit(limit: HistoryLimit): void;
  reload(): void;
}

export interface LaunchedHistory {
  app: ElectronApplication;
  page: Page;
  call<K extends keyof Harness>(name: K, ...args: Parameters<Harness[K]>): Promise<Awaited<ReturnType<Harness[K]>>>;
  close(): Promise<void>;
}

export const entry = (n: number, text = `entry ${n}`, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id: `id-${n}`,
  time: Date.now() - n * 60_000,
  text,
  durationMs: 7000,
  language: 'en',
  model: 'parakeet',
  outcome: 'pasted',
  ...over,
});

/** Starts with the given state; `before` runs in main ahead of the first load of the page. */
export async function launchHistory(
  seed: HistoryEntry[] = [],
  state: { available?: boolean; limit?: HistoryLimit } = {},
): Promise<LaunchedHistory> {
  const root = await mkdtemp(path.join(tmpdir(), 'fluister-history-'));
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-harness.mjs');
  execFileSync(process.execPath, [script, root]);
  const app = await electron.launch({
    args: [path.join(root, 'main.cjs')],
    env: { ...process.env, FLUISTER_HISTORY_ROOT: root } as Record<string, string>,
  });
  const page = await app.firstWindow();
  const call: LaunchedHistory['call'] = (name, ...args) =>
    app.evaluate(
      (_electron, { name, args }) => {
        const harness = (globalThis as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[
          '__historyHarness'
        ]!;
        return harness[name]!(...args) as never;
      },
      { name, args: args as unknown[] },
    );
  await expect.poll(() => app.evaluate(() => '__historyHarness' in globalThis)).toBe(true);
  if (state.available === false) await call('setAvailable', false);
  if (state.limit !== undefined) await call('setLimit', state.limit);
  for (const e of seed) await call('add', e);
  await call('reload');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return {
    app,
    page,
    call,
    async close() {
      await app.close().catch(() => undefined);
      await rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
    },
  };
}
