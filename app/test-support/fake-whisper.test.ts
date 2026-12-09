// app/fixtures/fake-whisper.mjs (SPEC §8.3) behaves as its header says.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FIXTURES_DIR } from './paths';

const SCRIPT = path.join(FIXTURES_DIR, 'fake-whisper.mjs');
const dirs: string[] = [];

function run(args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 20_000,
  });
}

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'fake-whisper-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('fake-whisper.mjs', () => {
  it('prints one timestamped line per sentence, UTF-8 intact', () => {
    const r = run(['-l', 'nl', '-f', 'audio.wav'], { FAKE_WHISPER_TEXT: 'Ik heb één idee. Voor het café!' });
    expect(r.status).toBe(0);
    expect(r.stdout.trim().split('\n')).toEqual([
      '[00:00:00.000 --> 00:00:00.960]   Ik heb één idee.',
      '[00:00:00.960 --> 00:00:01.800]   Voor het café!',
    ]);
  });

  it('records its arguments, working folder and GGML_* variable names', () => {
    const dir = tempDir();
    const log = path.join(dir, 'args.jsonl');
    run(['-m', 'Zoë ünï/model.bin', '-t', '4'], { FAKE_WHISPER_ARGS_FILE: log, GGML_TEST_FLAG: '1' });
    run(['--version'], { FAKE_WHISPER_ARGS_FILE: log });
    const lines = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[0]!.argv).toEqual(['-m', 'Zoë ünï/model.bin', '-t', '4']);
    expect(lines[0]!.ggmlVars).toContain('GGML_TEST_FLAG');
    expect(typeof lines[0]!.cwd).toBe('string');
    expect(lines[1]!.argv).toEqual(['--version']);
  });

  it('answers --version', () => {
    const r = run(['--version']);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^whisper\.cpp fake/);
  });

  it('fails with an error on stderr and the chosen exit code', () => {
    const r = run([], { FAKE_WHISPER_MODE: 'fail', FAKE_WHISPER_EXIT_CODE: '3' });
    expect(r.status).toBe(3);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('error:');
  });

  it('sleeps and prints rising progress to stderr', () => {
    const started = Date.now();
    const r = run([], { FAKE_WHISPER_SLEEP_MS: '400', FAKE_WHISPER_PROGRESS: '1' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(350);
    const percents = [...r.stderr.matchAll(/progress = (\d+)%/g)].map((m) => Number(m[1]));
    expect(percents).toEqual([25, 50, 75, 100]);
  });

  it('hangs until killed', async () => {
    const child = spawn(process.execPath, [SCRIPT], { env: { ...process.env, FAKE_WHISPER_MODE: 'hang' } });
    const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
    const alive = await Promise.race([exited.then(() => false), new Promise((r) => setTimeout(() => r(true), 700))]);
    expect(alive).toBe(true);
    child.kill();
    await exited;
  });
});
