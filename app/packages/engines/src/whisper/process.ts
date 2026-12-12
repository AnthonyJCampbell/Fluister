// How the engine processes start (SPEC §4.4.3): by absolute path, `shell: false`, every GGML_* variable removed from
// the environment, never `detached`, no console window.
//
// The working directory and the model argument come from one function, processLaunch(), because SPEC and S1a
// disagree (Spec question 1 in PR #84; #42):
//   - 'engine-folder' (SPEC §4.4.3 Process line): cwd = the engine folder, `-m` = the model's absolute path.
//     whisper.cpp reads its arguments in the system code page, so a model path with non-ASCII characters (the user
//     name is in %LOCALAPPDATA%) crashes it (S1a: exit 0xC0000409), and 8.3 short names are off on the demo laptop.
//   - 'model-folder' (S1a's working method, the non-ASCII bullet's TBD): cwd = the model's folder, `-m` = the bare
//     file name, which is ASCII for every catalogue model. Windows still loads the backend DLLs from the exe's folder.
import type { SpawnOptions } from 'node:child_process';
import path from 'node:path';

export type CwdMethod = 'model-folder' | 'engine-folder';

/** The method in use. Changing the answer to the Spec question is this one line. */
export const CWD_METHOD: CwdMethod = 'model-folder';

export function processLaunch(
  engineDir: string,
  modelPath: string,
  method: CwdMethod = CWD_METHOD,
): { cwd: string; modelArg: string } {
  return method === 'model-folder'
    ? { cwd: path.dirname(modelPath), modelArg: path.basename(modelPath) }
    : { cwd: engineDir, modelArg: modelPath };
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
