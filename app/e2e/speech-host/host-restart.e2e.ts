// SLICES S24: kill the speech host mid-dictation → transcribe_failed, the host comes back, the next dictation works.
// Runs the real utilityProcess, MessageChannelMain, supervisor, ParakeetEngine, state machine and pipeline; the host
// runs the real host loop on a stand-in for sherpa-onnx (no model needed). The test bundles its own Electron main
// (host-restart.e2e-main.ts) and worker (host-restart.e2e-worker.ts) with Vite, the way scripts/build.mjs builds
// main and workers, so nothing test-only enters the app build.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { build } from 'vite';
import { DESKTOP_DIR } from '../../test-support/paths';
import { FAKE_TEXT } from '../../packages/engines/src/parakeet/fake-sherpa.test-util';

const KEY = '__speechHostTest';

let root: string;
let out: string;
let electronApp: ElectronApplication;

async function bundle(entry: string, fileName: string): Promise<void> {
  await build({
    configFile: false,
    root: DESKTOP_DIR,
    logLevel: 'warn',
    mode: 'production',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: entry,
      outDir: out,
      emptyOutDir: false,
      target: 'node22',
      minify: false,
      sourcemap: false,
      rolldownOptions: {
        external: ['electron', /^electron\/.+/, /^node:/, ...builtinModules, 'sherpa-onnx-node'],
        output: { format: 'cjs', entryFileNames: fileName, codeSplitting: false },
      },
    },
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the hook lives in another process
function call(method: string, ...args: unknown[]): Promise<any> {
  return electronApp.evaluate(
    (_e, { key, method, args }) => {
      const h = (globalThis as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[key]!;
      return h[method]!(...args);
    },
    { key: KEY, method, args },
  );
}

async function logEvents(): Promise<string[]> {
  await call('flushLogs');
  const text = await readFile(path.join(root, 'logs', 'fluister.log'), 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => (JSON.parse(l) as { event: string }).event);
}

/** Press, speak for `ms` on the fake clock, press again. */
async function dictate(ms: number): Promise<void> {
  await call('setMicSpeaking', true);
  expect(await call('pressHotkey', 'dictate')).toBe(true);
  await call('advanceClock', ms);
  expect(await call('state')).toBe('recording');
  await call('pressHotkey', 'dictate');
  await call('advanceClock', 100);
}

test.beforeAll(async () => {
  out = await mkdtemp(path.join(tmpdir(), 'fluister-host-e2e-build-'));
  const dir = path.join(DESKTOP_DIR, 'src', 'main');
  await bundle(path.join(dir, 'host-restart.e2e-main.ts'), 'main.cjs');
  await bundle(path.join(dir, 'host-restart.e2e-worker.ts'), 'worker.cjs');
});

test.afterAll(async () => {
  await rm(out, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
});

test.beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'fluister-host-e2e-'));
  electronApp = await electron.launch({
    args: [path.join(out, 'main.cjs')],
    env: {
      ...process.env,
      FLUISTER_TEST_ROOT: root,
      FLUISTER_SPEECH_HOST_TEST_WORKER: path.join(out, 'worker.cjs'),
    } as Record<string, string>,
  });
  await expect
    .poll(() => electronApp.evaluate((_e, key) => typeof (globalThis as Record<string, unknown>)[key], KEY), {
      timeout: 20_000,
    })
    .toBe('object');
});

test.afterEach(async () => {
  await electronApp.close().catch(() => undefined);
  await rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
});

test('the host starts, loads and passes its self-test at start-up', async () => {
  expect(await call('hostStarts')).toBe(1);
  await expect.poll(logEvents).toContain('engine_selftest');
  expect(await call('overlayViews')).not.toContainEqual(expect.objectContaining({ code: 'engine_failed' }));
});

test('kill the host mid-dictation → transcribe_failed; the host comes back and the next dictation works', async () => {
  await expect.poll(logEvents).toContain('engine_selftest');
  // Every decode in this first host takes 30 s: the dictation is still being written when the host dies.
  await dictate(1500);
  await expect.poll(() => call('transcribeSent')).toBeGreaterThanOrEqual(1);
  expect(await call('state')).toBe('transcribing');

  await call('setDecodeMs', 5); // for the host that replaces it
  expect(await call('killHost')).toBe(true);

  await expect
    .poll(async () =>
      (await call('overlayViews'))
        .filter((v: { kind: string }) => v.kind === 'message')
        .map((v: { code: string }) => v.code),
    )
    .toContain('transcribe_failed');
  await expect
    .poll(async () => {
      await call('advanceClock', 100);
      return call('state');
    })
    .toBe('idle');
  expect(await call('pastedTexts')).toEqual([]);

  // The host is back, and the model was loaded again.
  await expect.poll(() => call('hostStarts')).toBe(2);
  await expect.poll(logEvents).toContain('speech_host_restarted');

  await dictate(1500);
  await expect
    .poll(async () => {
      await call('advanceClock', 100);
      return ((await call('pastedTexts')) as string[]).map((t) => t.trim());
    })
    .toEqual([FAKE_TEXT]);
  // Nothing the user said reaches the log (rule §2.1).
  const log = await readFile(path.join(root, 'logs', 'fluister.log'), 'utf8');
  expect(log).not.toContain(FAKE_TEXT);
});
