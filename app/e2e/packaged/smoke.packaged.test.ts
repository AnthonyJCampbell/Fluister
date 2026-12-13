// SLICES S15 "Done when", SPEC §9: the build:dir output starts and both start-up self-tests pass. Playwright cannot
// attach to a packaged build (inspect fuse off, S1b), so this reads the log: launch the exe, wait for `app_start` and
// `engine_selftest` with ok true (the default model's self-test and the VAD check, §4.4.4), kill it. The run is kept
// out of the real user folders with --user-data-dir and a temporary LOCALAPPDATA, so the only models it can find are
// the built-in ones in <resources>/models/. A second test checks what build:dir put in <resources> (§3.6, §4.4.3).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { APP_DIR, packagedExePath } from '../../test-support/paths';

const exe = packagedExePath();
const resources =
  process.platform === 'darwin'
    ? path.join(path.dirname(path.dirname(exe)), 'Resources')
    : path.join(path.dirname(exe), 'resources');

let child: ChildProcess | null = null;
let dir: string | null = null;

afterEach(async () => {
  if (child !== null && child.exitCode === null && child.signalCode === null) {
    const gone = new Promise((resolve) => child!.once('exit', resolve));
    child.kill();
    await gone;
  }
  child = null;
  if (dir !== null) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  dir = null;
});

type LogLine = Record<string, unknown>;

async function waitForEvent(logFile: string, name: string, timeoutMs: number): Promise<LogLine> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const text = await readFile(logFile, 'utf8').catch(() => '');
    for (const line of text.split('\n')) {
      if (!line.includes(`"${name}"`)) continue;
      const parsed = JSON.parse(line) as LogLine;
      if (parsed['event'] === name) return parsed;
    }
    if (child !== null && child.exitCode !== null) throw new Error(`the app exited (${child.exitCode}) before ${name}`);
    if (Date.now() > until) throw new Error(`timed out waiting for ${name}; log so far:\n${text}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

it('the packaged app starts and its start-up self-tests pass', async () => {
  if (!existsSync(exe)) throw new Error(`no packaged app at ${exe}: run npm run build:dir first`);
  dir = await mkdtemp(path.join(tmpdir(), 'fluister-packaged-smoke-'));
  const userData = path.join(dir, 'userData');
  const env: NodeJS.ProcessEnv = { ...process.env, LOCALAPPDATA: path.join(dir, 'local') };
  delete env['FLUISTER_TEST'];
  delete env['FLUISTER_TEST_ROOT'];
  child = spawn(exe, [`--user-data-dir=${userData}`], { env, stdio: 'ignore' });
  const logFile = path.join(userData, 'logs', 'fluister.log');

  const start = await waitForEvent(logFile, 'app_start', 30_000);
  expect(start['packaged']).toBe(true);
  const selfTest = await waitForEvent(logFile, 'engine_selftest', 90_000);
  expect(selfTest['ok']).toBe(true);
}, 150_000);

it('<resources> holds the whole whisper release folder, the built-in models and the unpacked natives', () => {
  if (!existsSync(exe)) throw new Error(`no packaged app at ${exe}: run npm run build:dir first`);
  const whisper = path.join(resources, 'whisper');
  expect(existsSync(path.join(whisper, process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server'))).toBe(
    true,
  );
  // Unmodified: the backend DLLs whisper loads from its own folder are all there; fetch-engine's marker is not.
  if (process.platform === 'win32') {
    const names = readdirSync(whisper);
    expect(names).toEqual(expect.arrayContaining(['whisper.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-cpu-x64.dll']));
  }
  expect(existsSync(path.join(whisper, '.fluister-sha256'))).toBe(false);

  // The default model and the VAD model as built-in models: <resources>/models/<id>/<file>, complete.
  const catalog = JSON.parse(readFileSync(path.join(APP_DIR, 'models', 'catalog.json'), 'utf8')) as {
    id: string;
    files: { name: string; size: number }[];
  }[];
  for (const id of ['parakeet-tdt-0.6b-v3-int8', 'silero-vad']) {
    const entry = catalog.find((e) => e.id === id);
    expect(entry, id).toBeDefined();
    for (const f of entry!.files) {
      const file = path.join(resources, 'models', id, f.name);
      expect(existsSync(file), file).toBe(true);
    }
  }

  // sherpa-onnx's native module and its DLLs load from outside the asar (SPEC §9).
  if (process.platform === 'win32') {
    const natives = path.join(resources, 'app.asar.unpacked', 'node_modules', 'sherpa-onnx-win-x64');
    for (const f of ['sherpa-onnx.node', 'sherpa-onnx-c-api.dll', 'onnxruntime.dll']) {
      expect(existsSync(path.join(natives, f)), f).toBe(true);
    }
  }
});
