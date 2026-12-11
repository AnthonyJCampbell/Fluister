// Helpers for the dictation e2e tests: call the test hook (SPEC §3.4) and read the log.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type ElectronApplication } from '@playwright/test';
import type { FluisterTestHook } from '../../packages/desktop/src/main/test-hook';
import { launchApp, type LaunchedApp } from '../../test-support/electron';

const TEST_HOOK_KEY = '__fluisterTest';

type Method = keyof FluisterTestHook;
type Args<M extends Method> = Parameters<FluisterTestHook[M]>;
type Ret<M extends Method> = Awaited<ReturnType<FluisterTestHook[M]>>;

/** Calls one test-hook method in the main process. */
export function hook<M extends Method>(app: ElectronApplication, method: M, ...args: Args<M>): Promise<Ret<M>> {
  return app.evaluate(
    (_electron, { key, method, args }) => {
      const h = (globalThis as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[key]!;
      return h[method]!(...args);
    },
    { key: TEST_HOOK_KEY, method, args: args as unknown[] },
  ) as Promise<Ret<M>>;
}

/** Launches the app in test mode and waits until the dictation app and its hook are up. */
export async function launchDictationApp(): Promise<LaunchedApp> {
  const launched = await launchApp();
  await expect
    .poll(
      () => launched.app.evaluate((_e, key) => typeof (globalThis as Record<string, unknown>)[key], TEST_HOOK_KEY),
      { timeout: 20_000 },
    )
    .toBe('object');
  return launched;
}

export interface LogRecord {
  event: string;
  level: string;
  [field: string]: unknown;
}

/** Flushes the logger and reads fluister.log from the test root. */
export async function readLog(launched: LaunchedApp): Promise<{ text: string; records: LogRecord[] }> {
  await hook(launched.app, 'flushLogs');
  const text = await readFile(path.join(launched.root, 'logs', 'fluister.log'), 'utf8').catch(() => '');
  const records = text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as LogRecord);
  return { text, records };
}

/** The last view the stub overlay showed. */
export async function lastView(app: ElectronApplication): Promise<unknown> {
  const views = await hook(app, 'overlayViews');
  return views.at(-1);
}

/** The message codes the overlay showed, in order. */
export async function messages(app: ElectronApplication): Promise<string[]> {
  const views = await hook(app, 'overlayViews');
  return views.flatMap((v) => (v.kind === 'message' ? [v.code] : []));
}
