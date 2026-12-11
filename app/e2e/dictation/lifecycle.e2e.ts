// SLICES S16 "Done when": lifecycle.e2e.ts (SPEC §3.6, §4.11): single instance, quit cleanup, start-up purge of the
// audio folder, engines killed on quit. Test mode (§3.4); FLUISTER_TEST_SPEECH_HOST=1 also starts the real speech host
// (a utilityProcess with no model loaded), so its process can be seen to end.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import electronPath from 'electron';
import type { LaunchedApp } from '../../test-support/electron';
import { DESKTOP_DIR } from '../../test-support/paths';
import { hook, launchDictationApp } from './hook';

const SHELL = '__fluisterShell';

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Clicks Quit Fluister in the tray and waits for the app to close. */
async function quitFromTray(launched: LaunchedApp): Promise<void> {
  const closed = launched.app.waitForEvent('close');
  await launched.app
    .evaluate(
      (_e, key) =>
        (globalThis as unknown as Record<string, { clickTrayItem(l: string): void }>)[key]!.clickTrayItem(
          'Quit Fluister',
        ),
      SHELL,
    )
    .catch(() => undefined); // the process may exit before the reply arrives
  await closed;
}

async function logRecords(root: string): Promise<{ event: string; [k: string]: unknown }[]> {
  const text = await readFile(path.join(root, 'logs', 'fluister.log'), 'utf8');
  return text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as { event: string });
}

test('single instance: a second launch with the same user data exits and hands over to the first', async () => {
  const launched = await launchDictationApp();
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(electronPath as unknown as string, [DESKTOP_DIR], {
        env: { ...process.env, FLUISTER_TEST: '1', FLUISTER_TEST_ROOT: launched.root },
        stdio: 'ignore',
      });
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('the second instance did not exit within 30 s'));
      }, 30_000);
      child.on('exit', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    expect(code).toBe(0);
    await expect.poll(() => hook(launched.app, 'secondInstances')).toBe(1);
    expect(await hook(launched.app, 'state')).toBe('idle');
  } finally {
    await launched.close();
  }
});

test('quit during a recording: the dictation is aborted, nothing is pasted, the log is flushed', async () => {
  const launched = await launchDictationApp();
  try {
    const { app } = launched;
    await hook(app, 'setForeground', { handle: 'editor', elevated: false });
    expect(await hook(app, 'pressHotkey', 'dictate')).toBe(true);
    await hook(app, 'advanceClock', 1000);
    expect(await hook(app, 'state')).toBe('recording');
    await quitFromTray(launched);

    const records = await logRecords(launched.root);
    const stopped = records.filter((r) => r.event === 'recording_stopped');
    expect(stopped.map((r) => r['reason'])).toEqual(['escape']);
    expect(records.some((r) => r.event === 'delivery')).toBe(false);
    expect(records.some((r) => r.event === 'error')).toBe(false);
  } finally {
    await launched.close();
  }
});

test('start-up purge: whatever an earlier run left in the audio folder is gone', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'fluister-e2e-purge-'));
  const audio = path.join(root, 'localAppData', 'Fluister', 'audio');
  await mkdir(path.join(audio, 'old-dictation'), { recursive: true });
  await writeFile(path.join(audio, 'old-dictation', 'segment-0.wav'), 'RIFF....WAVE');
  await writeFile(path.join(audio, 'stray.wav'), 'RIFF....WAVE');
  const launched = await launchDictationApp({ FLUISTER_TEST_ROOT: root });
  try {
    expect(existsSync(audio)).toBe(true);
    expect(await readdir(audio)).toEqual([]);
  } finally {
    await launched.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('engines killed on quit: the speech host process ends with the app', async () => {
  const launched = await launchDictationApp({ FLUISTER_TEST_SPEECH_HOST: '1' });
  try {
    let pid: number | null = null;
    await expect
      .poll(async () => {
        pid = await hook(launched.app, 'speechHostPid');
        return pid;
      })
      .not.toBeNull();
    expect(alive(pid!)).toBe(true);
    await quitFromTray(launched);
    await expect.poll(() => alive(pid!), { timeout: 10_000 }).toBe(false);
  } finally {
    await launched.close();
  }
});

test('a quit that gets stuck still ends the process', async () => {
  const launched = await launchDictationApp();
  const child = launched.app.process();
  try {
    await hook(launched.app, 'hangQuit');
    const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
    const startedAt = Date.now();
    await launched.app
      .evaluate(
        (_e, key) =>
          (globalThis as unknown as Record<string, { clickTrayItem(l: string): void }>)[key]!.clickTrayItem(
            'Quit Fluister',
          ),
        SHELL,
      )
      .catch(() => undefined);
    const deadline = new Promise<string>((resolve) => setTimeout(() => resolve('still running'), 20_000).unref());
    expect(await Promise.race([exited, deadline])).toBe(0);
    // It really was stuck: only the exit deadline (7 s) ended it.
    expect(Date.now() - startedAt).toBeGreaterThan(5_000);
  } finally {
    if (child.exitCode === null) child.kill();
    await launched.close();
  }
});
