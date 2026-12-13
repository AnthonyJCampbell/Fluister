// Test helpers for the Whisper engine without the real binary (SLICES S11). Only *.test.ts files import this.
//   - a fake whisper-server (a Node script written to a temp folder): records its arguments and every request, and
//     per request does what a control file says: answer, sleep, print progress, go quiet, crash, or answer garbage;
//   - fake-whisper.mjs (app/fixtures, SPEC §8.3) for whisper-cli, and a cli that prints garbage;
//   - an engine folder with placeholder exes, a spawn function that runs the fakes under Node, and an audio folder.
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { InstalledModel } from '@fluister/core/contracts/engine';
import type { AudioFiles, SpawnFn, WhisperEngineOptions } from './engine';

/** app/fixtures (test-support/paths.ts's FIXTURES_DIR; packages may not import test-support). */
const FIXTURES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../fixtures');

const FAKE_SERVER = String.raw`
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
const argv = process.argv.slice(2);
const env = process.env;
const log = (o) => env.FAKE_SERVER_LOG && appendFileSync(env.FAKE_SERVER_LOG, JSON.stringify(o) + '\n');
const ggmlVars = Object.keys(env).filter((k) => k.toUpperCase().startsWith('GGML_'));
const opt = (n) => { const i = argv.indexOf(n); return i < 0 ? undefined : argv[i + 1]; };
log({ kind: 'start', argv, cwd: process.cwd(), ggmlVars, pid: process.pid, modelFound: existsSync(opt('-m')) });
process.stderr.write('load_backend: loaded CPU backend from C:\\Users\\Zoë ünï\\engine\\ggml-cpu-haswell.dll\n');
const start = env.FAKE_SERVER_START ?? 'ok';
if (start === 'fail-model' || !existsSync(opt('-m'))) {
  process.stderr.write("whisper_init_from_file_with_params_no_state: failed to load model\n");
  process.exit(1);
}
if (start === 'die') process.exit(3);
const control = () => {
  try { return JSON.parse(readFileSync(env.FAKE_SERVER_CONTROL, 'utf8')); } catch { return {}; }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const progress = (pct) => process.stderr.write('whisper_print_progress_callback: progress = ' + String(pct).padStart(3) + '%\n');
const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    if (start === 'never-ready') { res.statusCode = 503; res.end('loading'); return; }
    res.end('<html>whisper.cpp server</html>');
    if (start === 'die-after-ready') setTimeout(() => process.exit(3), 30);
    return;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString('latin1');
  const fields = {};
  for (const m of body.matchAll(/name="([^"]+)"\r\n\r\n([^\r]*)\r\n/g)) fields[m[1]] = m[2];
  const wav = body.includes('Content-Type: audio/wav') && body.includes('RIFF') && body.includes('WAVE');
  const c = control();
  log({ kind: 'request', fields, wav });
  const mode = c.mode ?? 'ok';
  let closed = false;
  req.on('close', () => { closed = true; });
  res.on('close', () => { if (!res.writableEnded) log({ kind: 'closed' }); });
  if (mode === 'crash') { await sleep(50); process.exit(c.exitCode ?? 3221226505); }
  if (mode === 'quiet') { progress(0); return; }
  if (mode === 'busy') { for (let p = 0; ; p = (p + 1) % 100) { if (closed) return; progress(p); await sleep(50); } }
  const steps = c.progress ? 4 : 1;
  for (let i = 1; i <= steps; i++) {
    await sleep((c.sleepMs ?? 0) / steps);
    if (closed) return;
    if (c.progress) progress(Math.round((i / steps) * 100));
  }
  if (mode === 'garbage') { res.end('not json{'); return; }
  if (mode === 'status500') { res.statusCode = 500; res.end('{"error":"failed"}'); return; }
  const text = c.text ?? 'And so my fellow Americans, ask not what your country can do for you.';
  const language = fields.language === 'auto' ? (c.detected ?? 'dutch') : ({ en: 'english', nl: 'dutch' })[fields.language];
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ task: 'transcribe', language, duration: 1, text, segments: text ? [{ id: 0, text: ' ' + text, start: 0, end: 1, avg_logprob: -0.2, no_speech_prob: 0.05 }] : [] }));
});
server.listen(Number(opt('--port')), opt('--host'));
`;

const GARBAGE_CLI = String.raw`
if (process.argv.includes('--version')) { process.stdout.write('whisper.cpp version: 0.0.0\n'); process.exit(0); }
process.stdout.write('\u0000\u0001 this is not whisper output\nerror?\n');
`;

export interface FakeRequest {
  kind: 'request';
  fields: Record<string, string>;
  wav: boolean;
}
export interface FakeStart {
  kind: 'start';
  argv: string[];
  cwd: string;
  ggmlVars: string[];
  pid: number;
  modelFound: boolean;
}

export interface Rig {
  root: string;
  engineDir: string;
  modelDir: string;
  modelFile: string;
  model: InstalledModel;
  /** Changes what the fake server does with its next requests. */
  control(c: {
    mode?: 'ok' | 'crash' | 'quiet' | 'busy' | 'garbage' | 'status500';
    sleepMs?: number;
    progress?: boolean;
    text?: string;
    detected?: string;
    exitCode?: number;
  }): void;
  starts(): FakeStart[];
  requests(): FakeRequest[];
  closedRequests(): number;
  /** Lines fake-whisper.mjs wrote (one per cli run). */
  cliRuns(): { argv: string[]; cwd: string; ggmlVars: string[] }[];
  /** Run the garbage cli instead of fake-whisper.mjs. */
  useGarbageCli(on: boolean): void;
  audioFiles: AudioFiles & { written: string[]; left(): string[] };
  spawn: SpawnFn;
  options(extra?: Partial<WhisperEngineOptions> & { env?: Record<string, string> }): WhisperEngineOptions;
  cleanup(): void;
}

export function makeRig(modelFolderName = 'base-q5_1'): Rig {
  const root = mkdtempSync(path.join(os.tmpdir(), 'fluister-whisper-'));
  // The engine folder is reached through a link (a junction on Windows, which needs no admin rights), like macOS's
  // /var -> /private/var temp folder (#108): a child reports its cwd with the link resolved or not, so tests compare
  // paths with samePath().
  const realEngineDir = path.join(root, 'engine-real');
  const engineDir = path.join(root, 'resources', 'whisper');
  const modelDir = path.join(root, 'models', modelFolderName);
  const audioDir = path.join(root, 'audio');
  mkdirSync(realEngineDir, { recursive: true });
  mkdirSync(path.dirname(engineDir), { recursive: true });
  symlinkSync(realEngineDir, engineDir, process.platform === 'win32' ? 'junction' : 'dir');
  mkdirSync(modelDir, { recursive: true });
  mkdirSync(audioDir, { recursive: true });
  for (const exe of ['whisper-server.exe', 'whisper-cli.exe']) writeFileSync(path.join(engineDir, exe), 'MZ');
  const modelFile = path.join(modelDir, 'ggml-base-q5_1.bin');
  writeFileSync(modelFile, 'not a real model');
  const fakeServer = path.join(root, 'fake-whisper-server.mjs');
  writeFileSync(fakeServer, FAKE_SERVER);
  const garbageCli = path.join(root, 'garbage-cli.mjs');
  writeFileSync(garbageCli, GARBAGE_CLI);
  const controlFile = path.join(root, 'control.json');
  const serverLog = path.join(root, 'server.log');
  const cliLog = path.join(root, 'cli.log');
  writeFileSync(controlFile, '{}');
  let garbage = false;

  const lines = <T>(file: string): T[] =>
    existsSync(file)
      ? readFileSync(file, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l) as T)
      : [];

  const spawnFn: SpawnFn = (file, args, options) => {
    const script =
      path.basename(file).toLowerCase() === 'whisper-server.exe'
        ? fakeServer
        : garbage
          ? garbageCli
          : path.join(FIXTURES_DIR, 'fake-whisper.mjs');
    return spawn(process.execPath, [script, ...args], options);
  };

  const written: string[] = [];
  let n = 0;
  const audioFiles: Rig['audioFiles'] = {
    written,
    left: () => readdirSync(audioDir),
    async withFile(bytes, use) {
      const dir = path.join(audioDir, `d${++n}`);
      mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'segment.wav');
      try {
        writeFileSync(file, bytes);
        written.push(file);
        return await use(file);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };

  return {
    root,
    engineDir,
    modelDir,
    modelFile,
    model: { id: modelFolderName, engine: 'whisper', files: [`${modelFolderName}/ggml-base-q5_1.bin`], builtIn: false },
    control: (c) => writeFileSync(controlFile, JSON.stringify(c)),
    starts: () =>
      lines<{ kind: string }>(serverLog)
        .filter((l): l is FakeStart => l.kind === 'start')
        .map((l) => ({ ...l, cwd: asMacReports(l.cwd) })),
    requests: () => lines<{ kind: string }>(serverLog).filter((l): l is FakeRequest => l.kind === 'request'),
    closedRequests: () => lines<{ kind: string }>(serverLog).filter((l) => l.kind === 'closed').length,
    cliRuns: () =>
      lines<{ argv: string[]; cwd: string; ggmlVars: string[] }>(cliLog).map((l) => ({
        ...l,
        cwd: asMacReports(l.cwd),
      })),
    useGarbageCli: (on) => {
      garbage = on;
    },
    audioFiles,
    spawn: spawnFn,
    options: (extra = {}) => {
      const { env: extraEnv, ...rest } = extra;
      return {
        mode: 'server',
        engineDir,
        resolveFile: (_m, f) => path.join(root, 'models', f),
        audioFiles,
        spawn: spawnFn,
        readyTimeoutMs: 15_000,
        env: {
          ...process.env,
          GGML_NTHREADS: '99',
          ggml_sched: 'x',
          FAKE_SERVER_LOG: serverLog,
          FAKE_SERVER_CONTROL: controlFile,
          FAKE_WHISPER_ARGS_FILE: cliLog,
          ...extraEnv,
        },
        ...rest,
      };
    },
    cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  };
}

/**
 * A child's cwd as macOS reports it: with links resolved (getcwd gives /private/var/... for a cwd under /var). Windows
 * gives back the link path itself, so without this the Windows run could not catch a plain string compare (#108).
 */
function asMacReports(cwd: string): string {
  try {
    return realpathSync.native(cwd);
  } catch {
    return cwd; // the folder is already gone
  }
}

/** Whether two paths name the same folder: links resolved on both sides; case-insensitive on Windows (#108). */
export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => {
    const r = realpathSync.native(path.resolve(p));
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

/** Whether a process id still runs. */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Polls `check` until it is true or `ms` passes. */
export async function eventually(check: () => boolean, ms = 10_000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return check();
}
