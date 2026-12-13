// How the engine processes start (SPEC §4.4.3, §2 rule 6, D33): by absolute path, `shell: false`, every GGML_*
// variable removed from the environment, never `detached`, no console window, and always with the engine folder as the
// working directory. ggml looks for its backend DLLs (ggml-cpu-*.dll) in the working directory too, so a working
// directory anywhere else (such as the user-writable models folder) would let a planted DLL run inside the engine.
// `-m` gets the model's absolute path. whisper.cpp reads its arguments in the system code page, so it cannot open a
// path with characters outside printable ASCII (S1a: it crashes, exit 0xC0000409; 8.3 short names are off on the demo
// laptop). D33: the engine refuses such a path with `path_unsupported` before starting whisper.cpp.
import type { SpawnOptions } from 'node:child_process';

/** Working directory and `-m` for a model: the engine folder and the model's absolute path. */
export function processLaunch(engineDir: string, modelPath: string): { cwd: string; modelArg: string } {
  return { cwd: engineDir, modelArg: modelPath };
}

/** True when every character of `p` is printable ASCII (space to '~'), the only paths whisper.cpp can open (D33). */
export function isPathSupported(p: string): boolean {
  return /^[\x20-\x7E]+$/.test(p);
}

/** The environment without any GGML_* variable (case-insensitive: Windows variable names are). */
export function engineEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && !k.toUpperCase().startsWith('GGML_')) out[k] = v;
  }
  return out;
}

export function spawnOptions(cwd: string, env: Record<string, string>): SpawnOptions {
  return { cwd, env, shell: false, detached: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
}
