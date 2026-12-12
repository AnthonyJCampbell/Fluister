// Test mode gate (SPEC §3.4). Pure: no Electron imports, so the truth table runs as a unit test.
// S16 adds the test hook (globalThis.__fluisterTest); S2 only adds the shell hook the security suite needs.
import path from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;

/** Test mode needs FLUISTER_TEST exactly "1" and an unpackaged app. A packaged build ignores FLUISTER_TEST. */
export function isTestMode(env: Env, isPackaged: boolean): boolean {
  return !isPackaged && env['FLUISTER_TEST'] === '1';
}

export interface TestPaths {
  root: string;
  userData: string;
  sessionData: string;
  logs: string;
  temp: string;
  crashDumps: string;
}

/**
 * In test mode every path is rooted in FLUISTER_TEST_ROOT (a temp folder). Returns an error string when the root is
 * missing or not absolute: the app then refuses to start rather than touch the real user folders.
 */
export function testPaths(env: Env): TestPaths | { error: string } {
  const root = env['FLUISTER_TEST_ROOT'];
  if (root === undefined || root.trim() === '') return { error: 'FLUISTER_TEST_ROOT is not set' };
  if (!path.isAbsolute(root)) return { error: 'FLUISTER_TEST_ROOT must be an absolute path' };
  const r = path.resolve(root);
  return {
    root: r,
    userData: path.join(r, 'userData'),
    sessionData: path.join(r, 'sessionData'),
    logs: path.join(r, 'logs'),
    temp: path.join(r, 'temp'),
    crashDumps: path.join(r, 'crashDumps'),
  };
}

/** The test-only window kind the security e2e suite uses to probe the baseline (never created outside test mode). */
export const PROBE_WINDOW = { kind: 'probe', page: 'probe', testOnly: true } as const;

/** What main exposes on globalThis.__fluisterShell in test mode, for Playwright's electronApp.evaluate. */
export interface ShellTestHook {
  /** Every window kind the registry can create in this build. */
  windowKinds(): string[];
  /** Creates a window of that kind and resolves once its page has loaded. */
  openWindow(kind: string): Promise<{ id: number; url: string }>;
  /** The webPreferences the registry applied to that window (Electron cannot report devTools and spellcheck). */
  webPreferences(contentsId: number): Record<string, unknown> | null;
  /** Whether the tray icon exists (not destroyed) and whether the image it was given is empty. */
  trayState(): { alive: boolean; imageEmpty: boolean };
  /** Labels of the tray menu items, in order. */
  trayItems(): string[];
  /** Clicks a tray menu item by label (e.g. Quit). */
  clickTrayItem(label: string): void;
}

export const SHELL_HOOK_KEY = '__fluisterShell';
