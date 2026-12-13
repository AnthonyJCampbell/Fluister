// Launches the welcome harness (harness-main.ts) against the built renderer and preload.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import type { Settings } from '../../packages/core/src/contracts/settings';
import { DESKTOP_DIR } from '../../test-support/paths';

interface Harness {
  settings(): Settings;
  events(): string[];
  windowCount(): number;
  setApplyResult(r: 'ok' | 'in_use' | 'invalid'): void;
  fakeDictation(text: string): void;
}

export interface LaunchedWelcome {
  app: ElectronApplication;
  /** The welcome page; null when the app was started with the first run already done (no window). */
  page: Page | null;
  call<K extends keyof Harness>(name: K, ...args: Parameters<Harness[K]>): Promise<Awaited<ReturnType<Harness[K]>>>;
  close(): Promise<void>;
}

export async function launchWelcome(opts: { firstRunDone?: boolean } = {}): Promise<LaunchedWelcome> {
  const root = await mkdtemp(path.join(tmpdir(), 'fluister-welcome-'));
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-harness.mjs');
  execFileSync(process.execPath, [script, root]);
  const app = await electron.launch({
    args: [path.join(root, 'main.cjs')],
    env: {
      ...process.env,
      FLUISTER_WELCOME_ROOT: root,
      FLUISTER_WELCOME_DIST: path.join(DESKTOP_DIR, 'dist'),
      FLUISTER_WELCOME_FIRST_RUN: opts.firstRunDone === true ? '0' : '1',
    } as Record<string, string>,
  });
  let page: Page | null = null;
  if (opts.firstRunDone !== true) {
    page = await app.firstWindow();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  } else {
    await expect
      .poll(() =>
        app.evaluate(() => (globalThis as unknown as Record<string, unknown>)['__welcomeHarness'] !== undefined),
      )
      .toBe(true);
  }
  const call: LaunchedWelcome['call'] = (name, ...args) =>
    app.evaluate(
      (_electron, { name, args }) => {
        const harness = (globalThis as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[
          '__welcomeHarness'
        ]!;
        return harness[name]!(...args) as never;
      },
      { name, args: args as unknown[] },
    );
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
