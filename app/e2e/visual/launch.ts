// Starts the windows the visual checks photograph (SPEC §8.7), each from the harness its own slice already built for
// its e2e tests, at scale factor 1. The harness code is theirs (e2e/<screen>/harness-main.ts); this file only builds
// and starts it, with Chromium's scale forced to 1 so a runner or laptop at 125 % or 150 % takes the same picture.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { SHELL_HOOK_KEY } from '../../packages/desktop/src/main/test-mode';
import { launchApp } from '../../test-support/electron';
import { DESKTOP_DIR } from '../../test-support/paths';

const E2E_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(DESKTOP_DIR, 'dist');
const SCALE_ONE = '--force-device-scale-factor=1';

/** Each harness's folder under e2e/, the environment it reads, and the global it installs. */
const HARNESSES = {
  settings: { env: { FLUISTER_SETTINGS_ROOT: '{root}', FLUISTER_SETTINGS_DIST: DIST }, key: '__settingsHarness' },
  models: { env: { FLUISTER_SETTINGS_ROOT: '{root}', FLUISTER_SETTINGS_DIST: DIST }, key: '__settingsHarness' },
  welcome: {
    env: { FLUISTER_WELCOME_ROOT: '{root}', FLUISTER_WELCOME_DIST: DIST, FLUISTER_WELCOME_FIRST_RUN: '1' },
    key: '__welcomeHarness',
  },
  overlay: { env: { FLUISTER_OVERLAY_ROOT: '{root}', FLUISTER_OVERLAY_DIST: DIST }, key: '__overlayHarness' },
} as const;

export type HarnessName = keyof typeof HARNESSES;

export interface Launched {
  app: ElectronApplication;
  page: Page;
  /** Calls a function on the harness's global in main (`__settingsHarness.show('about')`). */
  call(name: string, ...args: unknown[]): Promise<unknown>;
  close(): Promise<void>;
}

export async function launchHarness(name: HarnessName): Promise<Launched> {
  const { env, key } = HARNESSES[name];
  const root = await mkdtemp(path.join(tmpdir(), `fluister-visual-${name}-`));
  execFileSync(process.execPath, [path.join(E2E_DIR, name, 'build-harness.mjs'), root]);
  const app = await electron.launch({
    args: [SCALE_ONE, path.join(root, 'main.cjs')],
    env: {
      ...process.env,
      ...Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v === '{root}' ? root : v])),
    } as Record<string, string>,
  });
  const page = await app.firstWindow();
  const call = (fn: string, ...args: unknown[]): Promise<unknown> =>
    app.evaluate(
      (_electron, { key, fn, args }) => {
        const harness = (globalThis as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[key]!;
        return harness[fn]!(...args) as never;
      },
      { key, fn, args },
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

/** The real app in test mode (§3.4) with the dev-only gallery window open. */
export async function launchGallery(): Promise<Omit<Launched, 'call'>> {
  const launched = await launchApp({ args: [SCALE_ONE] });
  const opened = await launched.app.evaluate(
    async (_e, key) =>
      (globalThis as unknown as Record<string, { openWindow(kind: string): Promise<{ url: string }> }>)[
        key
      ]!.openWindow('gallery'),
    SHELL_HOOK_KEY,
  );
  const page = launched.app.windows().find((w) => w.url() === opened.url)!;
  return { app: launched.app, page, close: () => launched.close() };
}
