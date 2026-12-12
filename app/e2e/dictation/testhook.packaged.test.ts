// SLICES S16 "Done when", SPEC §3.4 and §8.4: the packaged build ignores FLUISTER_TEST. Playwright cannot attach to a
// packaged build (inspect fuse off, S1b), so this is checked through the log: started with FLUISTER_TEST=1 and a
// FLUISTER_TEST_ROOT, the packaged app logs `app_start` with `testHook: false` and `packaged: true`, and puts nothing
// in the test root. The run is kept out of the real user folders with --user-data-dir and a temporary LOCALAPPDATA.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { packagedExePath } from '../../test-support/paths';

let child: ChildProcess | null = null;
let dir: string | null = null;

afterEach(async () => {
  if (child !== null && child.exitCode === null) {
    const gone = new Promise((resolve) => child!.once('exit', resolve));
    child.kill();
    await gone;
  }
  child = null;
  if (dir !== null) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  dir = null;
});

async function waitFor<T>(read: () => Promise<T | null>, timeoutMs: number): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== null) return value;
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 200));
  }
}

it('the packaged app ignores FLUISTER_TEST: app_start says testHook false, the test root stays empty', async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fluister-packaged-hook-'));
  const testRoot = path.join(dir, 'test-root');
  const userData = path.join(dir, 'userData');
  const local = path.join(dir, 'local');
  child = spawn(packagedExePath(), [`--user-data-dir=${userData}`], {
    env: { ...process.env, FLUISTER_TEST: '1', FLUISTER_TEST_ROOT: testRoot, LOCALAPPDATA: local },
    stdio: 'ignore',
  });
  const logFile = path.join(userData, 'logs', 'fluister.log');
  const start = await waitFor(async () => {
    const text = await readFile(logFile, 'utf8').catch(() => '');
    const line = text.split('\n').find((l) => l.includes('"app_start"'));
    return line === undefined ? null : (JSON.parse(line) as Record<string, unknown>);
  }, 30_000);
  expect(start['testHook']).toBe(false);
  expect(start['packaged']).toBe(true);
  // Test mode would have rooted every path in FLUISTER_TEST_ROOT.
  expect(existsSync(testRoot) ? await readdir(testRoot) : []).toEqual([]);
}, 60_000);
