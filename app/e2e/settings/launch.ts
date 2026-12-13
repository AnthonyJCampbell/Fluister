// Launches the settings harness (harness-main.ts) against the built renderer and preload.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import type { Settings } from '../../packages/core/src/contracts/settings';
import type { SettingsPage } from '../../packages/desktop/src/shared/ipc/settings';
import { DESKTOP_DIR } from '../../test-support/paths';

interface Harness {
  settings(): Settings;
  events(): string[];
  show(page?: SettingsPage): void;
  setPermission(p: 'granted' | 'denied'): void;
  setDevices(d: { id: string; label: string }[]): void;
  setApplyResult(r: 'ok' | 'in_use' | 'invalid'): void;
  setStartupFails(f: boolean): void;
  setModel(id: string): void;
  setIdle(idle: boolean): void;
  minimize(): void;
  restore(): void;
  level(db: number): void;
}

export interface LaunchedSettings {
  app: ElectronApplication;
  page: Page;
  call<K extends keyof Harness>(name: K, ...args: Parameters<Harness[K]>): Promise<Awaited<ReturnType<Harness[K]>>>;
  close(): Promise<void>;
}

export async function launchSettings(): Promise<LaunchedSettings> {
  const root = await mkdtemp(path.join(tmpdir(), 'fluister-settings-'));
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-harness.mjs');
  execFileSync(process.execPath, [script, root]);
  const app = await electron.launch({
    args: [path.join(root, 'main.cjs')],
    env: {
      ...process.env,
      FLUISTER_SETTINGS_ROOT: root,
      FLUISTER_SETTINGS_DIST: path.join(DESKTOP_DIR, 'dist'),
    } as Record<string, string>,
  });
  const page = await app.firstWindow();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const call: LaunchedSettings['call'] = (name, ...args) =>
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
