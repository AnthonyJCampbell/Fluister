// Rule §2.3 and §4.11: on start-up the audio folder is emptied. Audio only reaches the disk when an engine needs a
// file (the whisper-cli fallback, S11); whatever an earlier run left behind (a crash between write and `finally`) goes.
import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

/** Removes everything inside `dir` and keeps the folder. Returns how many entries were removed. Never throws. */
export async function purgeAudioFolder(dir: string): Promise<{ removed: number; failed: number }> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    await mkdir(dir, { recursive: true }).catch(() => undefined);
    return { removed: 0, failed: 0 };
  }
  let removed = 0;
  let failed = 0;
  for (const name of names) {
    try {
      await rm(path.join(dir, name), { recursive: true, force: true, maxRetries: 3 });
      removed++;
    } catch {
      failed++;
    }
  }
  return { removed, failed };
}
