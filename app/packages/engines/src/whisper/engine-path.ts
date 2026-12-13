// Engine path resolver (SPEC §2 rule 6, §4.4.3, §8.4): the only way the Whisper engine finds an executable to run.
// It hands out `<root>/<name>` for the two executables Fluister runs, and only when the file really lies directly in
// the engine folder: no other names, no separators, no `..`, and no link or junction that leads elsewhere (both paths
// are compared after resolving every link). In the packaged app the root is `<resources>/whisper/`, the release folder
// shipped unmodified (§3.6); in dev runs it is the pinned release in the dev cache (§3.2). Never user data or temp.
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';

export const ENGINE_EXES = ['whisper-server.exe', 'whisper-cli.exe'] as const;
export type EngineExe = (typeof ENGINE_EXES)[number];

/** `<resources>/whisper`: where the packaged app keeps the engine (§3.6). */
export function packagedEngineDir(resourcesPath: string): string {
  return path.join(resourcesPath, 'whisper');
}

export type EnginePathError = 'engine_missing' | 'refused';

/**
 * The absolute, link-free path of `name` inside `engineDir`, or why not: `refused` for anything that is not one of the
 * known executables directly inside the folder, `engine_missing` when the folder or file is not there.
 */
export function resolveEngineExe(
  engineDir: string,
  name: string,
): { ok: true; value: string } | { ok: false; error: EnginePathError } {
  if (!path.isAbsolute(engineDir)) return { ok: false, error: 'refused' };
  if (!(ENGINE_EXES as readonly string[]).includes(name)) return { ok: false, error: 'refused' };
  let root: string;
  let file: string;
  try {
    root = realpathSync.native(engineDir);
    file = realpathSync.native(path.join(engineDir, name));
  } catch {
    return { ok: false, error: 'engine_missing' };
  }
  // The resolved file must sit directly in the resolved folder, under its own name (case-insensitive on Windows).
  const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (!same(path.dirname(file), root) || !same(path.basename(file), name)) return { ok: false, error: 'refused' };
  try {
    if (!statSync(file).isFile()) return { ok: false, error: 'engine_missing' };
  } catch {
    return { ok: false, error: 'engine_missing' };
  }
  return { ok: true, value: file };
}
