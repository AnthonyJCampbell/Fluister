// Launch the built app in test mode (SPEC §3.4) for Playwright e2e tests. Every run gets its own temp root,
// so tests never touch the real user folders and parallel workers never share a single-instance lock.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, type ElectronApplication } from '@playwright/test';
import { SHELL_HOOK_KEY } from '../packages/desktop/src/main/test-mode';
import { DESKTOP_DIR } from './paths';

export interface LaunchedApp {
  app: ElectronApplication;
  /** FLUISTER_TEST_ROOT of this run. */
  root: string;
  close(): Promise<void>;
}

export async function launchApp(opts: { env?: Record<string, string>; args?: string[] } = {}): Promise<LaunchedApp> {
  const root = await mkdtemp(path.join(tmpdir(), 'fluister-e2e-'));
  const app = await electron.launch({
    // Chromium's fake capture device, so permission tests do not depend on a real microphone.
    args: ['--use-fake-device-for-media-stream', ...(opts.args ?? []), DESKTOP_DIR],
    env: { ...process.env, FLUISTER_TEST: '1', FLUISTER_TEST_ROOT: root, ...opts.env } as Record<string, string>,
  });
  // launch() resolves before the app's ready handler has run; wait for the shell hook it installs last.
  await expect
    .poll(() => app.evaluate((_e, key) => typeof (globalThis as Record<string, unknown>)[key], SHELL_HOOK_KEY), {
      timeout: 20_000,
    })
    .toBe('object');
  return {
    app,
    root,
    async close() {
      await app.close().catch(() => undefined);
      await rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
    },
  };
}
