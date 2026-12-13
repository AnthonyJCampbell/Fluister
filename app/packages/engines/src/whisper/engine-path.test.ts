// SLICES S11, SPEC §8.4 (hard rule 6): the engine path resolver refuses anything outside <resources>/whisper/.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENGINE_EXES, packagedEngineDir, resolveEngineExe } from './engine-path';

let tmp: string;
let resources: string;
let engineDir: string;
let outside: string;

beforeAll(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'fluister-engine-path-'));
  resources = path.join(tmp, 'resources');
  engineDir = packagedEngineDir(resources);
  outside = path.join(tmp, 'elsewhere');
  mkdirSync(engineDir, { recursive: true });
  mkdirSync(outside, { recursive: true });
  for (const exe of ENGINE_EXES) writeFileSync(path.join(engineDir, exe), 'MZ');
  writeFileSync(path.join(engineDir, 'main.exe'), 'MZ');
  writeFileSync(path.join(resources, 'whisper-cli.exe'), 'MZ'); // one level up: outside the engine folder
  writeFileSync(path.join(outside, 'whisper-server.exe'), 'MZ');
  mkdirSync(path.join(engineDir, 'sub'));
  writeFileSync(path.join(engineDir, 'sub', 'whisper-cli.exe'), 'MZ');
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('engine path resolver', () => {
  it('puts the packaged engine in <resources>/whisper', () => {
    expect(packagedEngineDir(path.join('C:', 'Program Files', 'Fluister', 'resources'))).toBe(
      path.join('C:', 'Program Files', 'Fluister', 'resources', 'whisper'),
    );
  });

  it('hands out the two engine executables that lie directly in the engine folder', () => {
    for (const exe of ENGINE_EXES) {
      const r = resolveEngineExe(engineDir, exe);
      expect(r.ok, exe).toBe(true);
      if (r.ok) expect(path.basename(r.value).toLowerCase()).toBe(exe);
    }
  });

  it('refuses any other file name, even one inside the engine folder', () => {
    for (const name of ['main.exe', 'whisper-server', 'whisper-server.exe.bat', 'cmd.exe', '', '.']) {
      expect(resolveEngineExe(engineDir, name), name).toEqual({ ok: false, error: 'refused' });
    }
  });

  it('refuses names that climb out of the folder or go into a subfolder', () => {
    const tries = [
      `..${path.sep}whisper-cli.exe`,
      '../whisper-cli.exe',
      `sub${path.sep}whisper-cli.exe`,
      'sub/whisper-cli.exe',
      path.join(outside, 'whisper-server.exe'),
      path.join(engineDir, 'whisper-server.exe'), // even its own absolute path: names only
    ];
    for (const name of tries) expect(resolveEngineExe(engineDir, name), name).toEqual({ ok: false, error: 'refused' });
  });

  it('refuses a relative engine folder (resolved against an unknown working directory)', () => {
    expect(resolveEngineExe(path.join('resources', 'whisper'), 'whisper-cli.exe')).toEqual({
      ok: false,
      error: 'refused',
    });
  });

  it('reports engine_missing when the folder or the file is not there', () => {
    expect(resolveEngineExe(path.join(tmp, 'no-such-folder'), 'whisper-server.exe')).toEqual({
      ok: false,
      error: 'engine_missing',
    });
    const empty = path.join(tmp, 'empty', 'whisper');
    mkdirSync(empty, { recursive: true });
    expect(resolveEngineExe(empty, 'whisper-cli.exe')).toEqual({ ok: false, error: 'engine_missing' });
  });

  it('never follows a link from the engine folder to a file elsewhere', () => {
    const dir = path.join(tmp, 'linked', 'whisper');
    mkdirSync(dir, { recursive: true });
    const link = path.join(dir, 'whisper-server.exe');
    try {
      symlinkSync(path.join(outside, 'whisper-server.exe'), link, 'file');
    } catch {
      // File symlinks need Developer Mode or admin on Windows; a directory junction needs neither.
      symlinkSync(outside, link, 'junction');
    }
    expect(resolveEngineExe(dir, 'whisper-server.exe')).toEqual({ ok: false, error: 'refused' });
  });

  it('never hands out a path outside the engine folder (property over many names)', () => {
    const names = [...ENGINE_EXES, 'x.exe', '..', '..\\..\\Windows\\System32\\cmd.exe', 'C:\\Windows\\notepad.exe'];
    for (const name of names) {
      const r = resolveEngineExe(engineDir, name);
      if (r.ok) expect(path.dirname(r.value).toLowerCase()).toBe(realpathSync.native(engineDir).toLowerCase());
    }
  });
});
