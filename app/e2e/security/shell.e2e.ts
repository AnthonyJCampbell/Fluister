// The S2 shell: starts with the tray, no application menu, quits from the tray, single instance,
// and test mode never falls back to the real user folders.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import electronPath from 'electron';
import { launchApp } from '../../test-support/electron';
import { DESKTOP_DIR } from '../../test-support/paths';

const HOOK = '__fluisterShell';

/** Runs the unpackaged app as a plain process and resolves with its exit code and stderr. */
function runPlain(env: Record<string, string | undefined>): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(electronPath as unknown as string, [DESKTOP_DIR], {
      env: { ...process.env, FLUISTER_TEST: undefined, FLUISTER_TEST_ROOT: undefined, ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('the app did not exit within 30 s'));
    }, 30_000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

test('starts with the tray and no application menu, and quits from the tray', async () => {
  const launched = await launchApp();
  try {
    const { app } = launched;
    const trayState = await app.evaluate(
      (_e, hook) => (globalThis as unknown as Record<string, { trayState(): unknown }>)[hook]!.trayState(),
      HOOK,
    );
    expect(trayState).toEqual({ alive: true, imageEmpty: false });
    const items = await app.evaluate(
      (_e, hook) => (globalThis as unknown as Record<string, { trayItems(): string[] }>)[hook]!.trayItems(),
      HOOK,
    );
    // S16 replaced the placeholder tray with the menu of SPEC §5.3 (S22 added History…).
    expect(items).toEqual([
      'Ready',
      'Copy last dictation',
      'Language',
      'Model',
      'History…',
      'Settings…',
      'Open log folder',
      'Quit Fluister',
    ]);
    expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu())).toBeNull();
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);

    const closed = app.waitForEvent('close');
    await app
      .evaluate(
        (_e, hook) =>
          (globalThis as unknown as Record<string, { clickTrayItem(l: string): void }>)[hook]!.clickTrayItem(
            'Quit Fluister',
          ),
        HOOK,
      )
      .catch(() => undefined); // the process may exit before the reply arrives
    await closed;
  } finally {
    await launched.close();
  }
});

test('a second instance with the same user data exits at once', async () => {
  const launched = await launchApp();
  try {
    const second = await runPlain({ FLUISTER_TEST: '1', FLUISTER_TEST_ROOT: launched.root });
    expect(second.code).toBe(0);
    // The first instance keeps running.
    expect(await launched.app.evaluate(({ app }) => app.isReady())).toBe(true);
  } finally {
    await launched.close();
  }
});

test('test mode without FLUISTER_TEST_ROOT refuses to start', async () => {
  const result = await runPlain({ FLUISTER_TEST: '1' });
  expect(result.code).toBe(2);
  expect(result.stderr).toContain('Fluister test mode refused to start: FLUISTER_TEST_ROOT is not set');
});

test('test mode keeps every Electron path inside the test root', async () => {
  const launched = await launchApp();
  try {
    const paths = await launched.app.evaluate(({ app }) =>
      (['userData', 'sessionData', 'logs', 'temp', 'crashDumps'] as const).map((n) => app.getPath(n)),
    );
    for (const p of paths) expect(path.relative(launched.root, p).startsWith('..'), p).toBe(false);
  } finally {
    await launched.close();
  }
});
