// SLICES S12 "Done when" (test:local, this laptop only): the real globalShortcut, RegisterHotKey and focus calls in
// Electron, driven with SendInput. hotkeys.local-harness.ts does the work in an Electron main process and prints its
// observations; this file builds it, runs it and checks them. Keys sent: Q, Ctrl+Alt+Shift+F19/F20, Pause, Esc.
// SPEC §8.2: first prove the environment works (a key sent to our own window arrives); if not, ENVIRONMENT-SKIPPED.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { builtinModules, createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '../../../../..');
const require = createRequire(import.meta.url);
const electronExe = require('electron') as unknown as string;
/** The bundle lives in a temp folder, so the external koffi is required by its absolute path. */
const koffiEntry = require.resolve('koffi');

type Ok = { ok: true } | { ok: false; error: string };
interface HarnessResult {
  error?: string;
  environment: { typed: string; codes: string[] };
  focus: {
    target: { handle: string; elevated: boolean | 'unknown' } | null;
    ownHandle: string;
    locked: boolean;
    self: boolean | 'unknown';
  };
  modifiers: { whileCtrlDown: boolean; afterRelease: boolean };
  register: Ok;
  press: { downs: number; pageSawF19: boolean };
  repeat: { downs: number };
  secondPress: { downs: number };
  pauseRegister: Ok;
  pause: { downs: number; pageSawPause: boolean };
  escRegister: Ok;
  esc: { downs: number; pageSawEscape: boolean };
  afterUnregister: {
    downs: Record<string, number>;
    pageSawF19: boolean;
    pageSawPause: boolean;
    pageSawEscape: boolean;
  };
  inUse: { holderReady: boolean; whileHeld: Ok; afterHolderQuit: Ok };
  ups: number;
  capabilities: { keyUp: boolean; detectsConflicts: boolean };
}

let outDir = '';
let result: HarnessResult | null = null;
let skipReason: string | null = null;

async function runHarness(main: string): Promise<{ line: string | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(electronExe, [main], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (d: Buffer) => (output += String(d)));
    child.stderr.on('data', (d: Buffer) => (output += String(d)));
    const timer = setTimeout(() => child.kill(), 50_000);
    child.on('exit', () => {
      clearTimeout(timer);
      const line = output.split(/\r?\n/).find((l) => l.startsWith('RESULT ')) ?? null;
      resolve({ line, output });
    });
  });
}

beforeAll(async () => {
  if (process.platform !== 'win32') {
    skipReason = 'not Windows';
    return;
  }
  outDir = await mkdtemp(path.join(tmpdir(), 'fluister-s12-local-'));
  await build({
    configFile: false,
    root: appRoot,
    logLevel: 'warn',
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: path.join(here, 'hotkeys.local-harness.ts'),
      outDir,
      emptyOutDir: false,
      target: 'node22',
      minify: false,
      rolldownOptions: {
        external: ['electron', 'koffi', /^node:/, ...builtinModules],
        output: { format: 'cjs', entryFileNames: 'main.cjs', codeSplitting: false, paths: { koffi: koffiEntry } },
      },
    },
  });
  const { line, output } = await runHarness(path.join(outDir, 'main.cjs'));
  if (line === null) throw new Error(`harness printed no RESULT:\n${output}`);
  result = JSON.parse(line.slice('RESULT '.length)) as HarnessResult;
  if (result.error !== undefined) throw new Error(`harness failed: ${result.error}`);
  const env = result.environment;
  if (!env.typed.includes('q') && !env.codes.includes('q'))
    skipReason =
      `a key sent to our own window did not arrive (typed ${JSON.stringify(env.typed)}; our window in front: ` +
      `${String(result.focus.target?.handle === result.focus.ownHandle)}; session locked: ${String(result.focus.locked)})`;
}, 120_000);

afterAll(async () => {
  if (outDir !== '') await rm(outDir, { recursive: true, force: true }).catch(() => undefined);
});

describe('Windows hotkeys and focus, real (test:local)', () => {
  const r = (ctx: { skip(note?: string): never }): HarnessResult => {
    if (skipReason !== null) {
      console.warn(`ENVIRONMENT-SKIPPED: ${skipReason}`);
      ctx.skip(`ENVIRONMENT-SKIPPED: ${skipReason}`);
    }
    return result!;
  };

  it('reports toggle only and never calls up()', (ctx) => {
    const res = r(ctx);
    expect(res.capabilities).toEqual({ keyUp: false, detectsConflicts: true });
    expect(res.ups).toBe(0);
  });

  it('a registered combo fires once and is consumed', (ctx) => {
    const res = r(ctx);
    expect(res.register.ok).toBe(true);
    expect(res.press).toEqual({ downs: 1, pageSawF19: false });
  });

  it('drops auto-repeats while the combo is held, and counts the next real press', (ctx) => {
    const res = r(ctx);
    expect(res.repeat.downs).toBe(2);
    expect(res.secondPress.downs).toBe(3);
  });

  it('Pause alone works through RegisterHotKey and is consumed', (ctx) => {
    const res = r(ctx);
    expect(res.pauseRegister.ok).toBe(true);
    expect(res.pause).toEqual({ downs: 1, pageSawPause: false });
  });

  it('cancel is plain Esc', (ctx) => {
    const res = r(ctx);
    expect(res.escRegister.ok).toBe(true);
    expect(res.esc).toEqual({ downs: 1, pageSawEscape: false });
  });

  it('after unregisterAll nothing fires and the keys reach the app again', (ctx) => {
    const res = r(ctx);
    expect(res.afterUnregister.downs).toEqual({ dictate: 3, cancel: 1, pasteLast: 1 });
    // Positive control for the "consumed" checks above: unregistered, the same keys reach the page.
    expect(res.afterUnregister.pageSawF19).toBe(true);
    expect(res.afterUnregister.pageSawPause).toBe(true);
    expect(res.afterUnregister.pageSawEscape).toBe(true);
  });

  it('reports in_use while another program holds the combo, and registers after it quits', (ctx) => {
    const res = r(ctx);
    expect(res.inUse.holderReady).toBe(true);
    expect(res.inUse.whileHeld).toEqual({ ok: false, error: 'in_use' });
    expect(res.inUse.afterHolderQuit.ok).toBe(true);
  });

  it('focus sees our own window in front, not elevated, session unlocked', (ctx) => {
    const res = r(ctx);
    expect(res.focus.target?.handle).toBe(res.focus.ownHandle);
    expect(res.focus.target?.elevated).toBe(res.focus.self);
    expect(res.focus.locked).toBe(false);
  });

  it('anyModifierDown sees a held Ctrl and its release', (ctx) => {
    const res = r(ctx);
    expect(res.modifiers).toEqual({ whileCtrlDown: true, afterRelease: false });
  });
});
