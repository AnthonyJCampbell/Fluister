// Launches the Models page harness (harness-main.ts) against the built renderer and preload.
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
  requests(): string[];
  setMode(id: string, mode: 'ok' | 'wrong' | 'error'): void;
  progress(id: string, fraction: number): void;
  finish(id: string): void;
  leftovers(id: string): string[];
  setDiskFull(id: string | null): void;
  setRemoveError(e: 'io' | null): void;
  setActivateFails(f: boolean): void;
}

export interface LaunchedModels {
  app: ElectronApplication;
  page: Page;
  call<K extends keyof Harness>(name: K, ...args: Parameters<Harness[K]>): Promise<Awaited<ReturnType<Harness[K]>>>;
  close(): Promise<void>;
}

export async function launchModels(opts: { modelsDir?: string } = {}): Promise<LaunchedModels> {
  const root = await mkdtemp(path.join(tmpdir(), 'fluister-models-'));
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-harness.mjs');
  execFileSync(process.execPath, [script, root]);
  const app = await electron.launch({
    args: [path.join(root, 'main.cjs')],
    env: {
      ...process.env,
      FLUISTER_SETTINGS_ROOT: root,
      ...(opts.modelsDir === undefined ? {} : { FLUISTER_MODELS_DIR: opts.modelsDir }),
      FLUISTER_SETTINGS_DIST: path.join(DESKTOP_DIR, 'dist'),
    } as Record<string, string>,
  });
  const page = await app.firstWindow();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const call: LaunchedModels['call'] = (name, ...args) =>
    app.evaluate(
      (_electron, { name, args }) => {
        const harness = (globalThis as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[
          '__settingsHarness'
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
