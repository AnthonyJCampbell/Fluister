// SLICES S21 "Done when": silent install to a temp folder, start, self-tests, uninstall. Opt-in (`npm run test:local`),
// needs `npm run dist` first. This test really installs on the machine it runs on (AGENTS.md §9), so:
//  - if Fluister is already installed here (uninstall entry, %LOCALAPPDATA%\Programs\Fluister, Start-menu shortcut or a
//    launch-at-sign-in value), it SKIPS and touches nothing;
//  - it installs only into a temp folder (/D=), runs the installed exe only with a throw-away --user-data-dir and
//    LOCALAPPDATA, and never touches the real %APPDATA%\Fluister;
//  - afterwards it asserts that nothing is left (files, shortcut, sign-in value, uninstall entry), and cleans up in a
//    `finally` even when an assertion fails;
//  - the app is started only from here, with no input sent to any window, and every process is ended.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { DESKTOP_DIR, RELEASE_DIR } from '../../test-support/paths';

// electron-builder names the key by a GUID derived from the appId (com.fluister.desktop), found by an install probe.
const UNINSTALL_ID = '45dc6826-68a9-52d9-a290-a25cd12e71be';
const UNINSTALL_KEY = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${UNINSTALL_ID}`;
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
// The value the app really writes (setLoginItemSettings without a name uses the AppUserModelId).
const RUN_VALUE = 'com.fluister.desktop';
const localAppData = process.env['LOCALAPPDATA'] ?? '';
const appData = process.env['APPDATA'] ?? '';
const defaultInstallDir = path.join(localAppData, 'Programs', 'Fluister');
const startMenu = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs');

function regQuery(key: string, value?: string): boolean {
  const args = value === undefined ? ['query', key] : ['query', key, '/v', value];
  return spawnSync('reg.exe', args, { stdio: 'ignore' }).status === 0;
}

function shortcuts(): string[] {
  try {
    return readdirSync(startMenu).filter((n) => /^Fluister.*\.lnk$/i.test(n));
  } catch {
    return [];
  }
}

/** What already exists on this machine and would make an install unsafe. Empty means clean. */
function existingInstall(): string[] {
  const found: string[] = [];
  if (regQuery(UNINSTALL_KEY)) found.push(`uninstall entry ${UNINSTALL_KEY}`);
  if (existsSync(defaultInstallDir)) found.push(defaultInstallDir);
  for (const s of shortcuts()) found.push(path.join(startMenu, s));
  if (regQuery(RUN_KEY, 'Fluister')) found.push(`${RUN_KEY}\\Fluister`);
  if (regQuery(RUN_KEY, RUN_VALUE)) found.push(`${RUN_KEY}\\${RUN_VALUE}`);
  return found;
}

function installerPath(): string | null {
  try {
    const name = readdirSync(RELEASE_DIR).find((n) => /^Fluister-Setup-.*\.exe$/.test(n));
    return name === undefined ? null : path.join(RELEASE_DIR, name);
  } catch {
    return null;
  }
}

async function waitForEvent(child: ChildProcess, logFile: string, name: string, timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const text = await readFile(logFile, 'utf8').catch(() => '');
    for (const line of text.split('\n')) {
      if (!line.includes(`"${name}"`)) continue;
      const parsed = JSON.parse(line) as Record<string, unknown>;
      if (parsed['event'] === name) return parsed;
    }
    if (child.exitCode !== null) throw new Error(`the installed app exited (${child.exitCode}) before ${name}`);
    if (Date.now() > until) throw new Error(`timed out waiting for ${name}; log so far:\n${text}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

it('installs silently to a temp folder, starts, passes the self-tests, and uninstalls without a trace', async (ctx) => {
  if (process.platform !== 'win32') return ctx.skip();
  const existing = existingInstall();
  if (existing.length > 0) {
    console.warn(`ENVIRONMENT-SKIPPED: Fluister is already installed on this machine (${existing.join('; ')}).`);
    return ctx.skip();
  }
  const setup = installerPath();
  if (setup === null) throw new Error(`no installer in ${RELEASE_DIR}: run npm run dist first`);

  const dir = await mkdtemp(path.join(tmpdir(), 'fluister-installer-'));
  const installDir = path.join(dir, 'app');
  const userData = path.join(dir, 'userData');
  let child: ChildProcess | null = null;
  let installed = false;
  try {
    // /D= must come last and is not quoted; the temp path has no spaces.
    installed = true;
    const inst = spawnSync(setup, ['/S', `/D=${installDir}`], { stdio: 'ignore' });
    expect(inst.status, 'silent install exit code').toBe(0);
    const exe = path.join(installDir, 'Fluister.exe');
    expect(existsSync(exe)).toBe(true);
    expect(existsSync(path.join(installDir, 'resources', 'whisper', 'whisper-server.exe'))).toBe(true);
    expect(existsSync(path.join(installDir, 'resources', 'licences.json'))).toBe(true);
    expect(existsSync(path.join(installDir, 'Uninstall Fluister.exe'))).toBe(true);
    expect(regQuery(UNINSTALL_KEY), 'uninstall entry').toBe(true);
    expect(shortcuts().length, 'Start-menu shortcut').toBeGreaterThan(0);

    // Start the installed app with a throw-away profile, as S15's smoke test does.
    const env: NodeJS.ProcessEnv = { ...process.env, LOCALAPPDATA: path.join(dir, 'local') };
    delete env['FLUISTER_TEST'];
    delete env['FLUISTER_TEST_ROOT'];
    child = spawn(exe, [`--user-data-dir=${userData}`], { env, stdio: 'ignore' });
    const logFile = path.join(userData, 'logs', 'fluister.log');
    const start = await waitForEvent(child, logFile, 'app_start', 30_000);
    expect(start['packaged']).toBe(true);
    const selfTest = await waitForEvent(child, logFile, 'engine_selftest', 90_000);
    expect(selfTest['ok']).toBe(true);
    const gone = new Promise((resolve) => child!.once('exit', resolve));
    child.kill();
    await gone;

    // Stand in for the app's "launch at login" value; uninstall must remove it.
    expect(spawnSync('reg.exe', ['add', RUN_KEY, '/v', RUN_VALUE, '/d', exe, '/f'], { stdio: 'ignore' }).status).toBe(
      0,
    );

    // `_?=` keeps the uninstaller in place and waits for it (without it, it copies itself away and returns at once).
    const un = spawnSync(path.join(installDir, 'Uninstall Fluister.exe'), ['/S', `_?=${installDir}`], {
      stdio: 'ignore',
    });
    expect(un.status, 'silent uninstall exit code').toBe(0);
    installed = false;
    await rm(installDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

    expect(existsSync(exe), 'exe removed').toBe(false);
    expect(regQuery(UNINSTALL_KEY), 'uninstall entry removed').toBe(false);
    expect(regQuery(RUN_KEY, RUN_VALUE), 'sign-in value removed').toBe(false);
    expect(shortcuts(), 'Start-menu shortcut removed').toEqual([]);
    expect(existsSync(defaultInstallDir), 'default install folder never used').toBe(false);
  } finally {
    if (child !== null && child.exitCode === null && child.signalCode === null) {
      const gone = new Promise((resolve) => child!.once('exit', resolve));
      child.kill();
      await gone;
    }
    // Everything below was absent before the test (checked at its start), so removing it is safe.
    if (installed) {
      spawnSync(path.join(installDir, 'Uninstall Fluister.exe'), ['/S', `_?=${installDir}`], { stdio: 'ignore' });
    }
    spawnSync('reg.exe', ['delete', RUN_KEY, '/v', RUN_VALUE, '/f'], { stdio: 'ignore' });
    spawnSync('reg.exe', ['delete', UNINSTALL_KEY, '/f'], { stdio: 'ignore' });
    for (const s of shortcuts()) await rm(path.join(startMenu, s), { force: true });
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}, 300_000);

it("electron-builder.yml keeps the person's data on uninstall and installs per user", async () => {
  const yml = await readFile(path.join(DESKTOP_DIR, 'electron-builder.yml'), 'utf8');
  expect(yml).toMatch(/deleteAppDataOnUninstall:\s*false/);
  expect(yml).toMatch(/perMachine:\s*false/);
  expect(yml).toMatch(/allowElevation:\s*false/);
});
