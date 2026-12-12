// The audio folder for the whisper-cli fallback (SPEC §2 rule 3, §3.6, §4.4.3): audio touches the disk only when an
// engine mode needs a file, then in its own folder under `%LOCALAPPDATA%\Fluister\audio\`, deleted in a `finally`.
// Each segment gets a fresh folder (`<audioDir>/<id>/segment.wav`): the engine does not know the dictation id, and a
// folder per file keeps a late or failed delete from touching any other audio. Whatever a crash leaves behind is
// emptied at the next start-up (lifecycle/audio-folder.ts, purgeAudioFolder). Paths are never logged here.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AudioFiles } from '@fluister/engines/whisper/engine';

export interface AudioFolderOptions {
  /** `%LOCALAPPDATA%\Fluister\audio` (lifecycle/paths.ts: audioDir). */
  audioDir: string;
  /** A fresh id per file (only letters, digits, '-' and '_'). */
  newId(): string;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function createAudioFolder({ audioDir, newId }: AudioFolderOptions): AudioFiles {
  return {
    async withFile<T>(bytes: Uint8Array, use: (file: string) => Promise<T>): Promise<T> {
      const id = newId();
      if (!SAFE_ID.test(id)) throw new Error('unsafe audio folder id');
      const dir = path.join(audioDir, id);
      try {
        await mkdir(dir, { recursive: true });
        const file = path.join(dir, 'segment.wav');
        await writeFile(file, bytes, { flag: 'wx' });
        return await use(file);
      } finally {
        // Windows may hold the file a moment after the engine process ended: retry before giving up.
        await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
      }
    },
  };
}
