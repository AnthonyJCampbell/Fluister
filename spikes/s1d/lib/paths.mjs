// Where the spike's models live: the shared dev cache (SPEC §3.2), never the repository.
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SPIKE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

export const DEV_CACHE = process.env.FLUISTER_DEV_CACHE
  || join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'Fluister-dev', 'cache');

export const PRIVATE_FIXTURES = process.env.FLUISTER_PRIVATE_FIXTURES
  || join(homedir(), 'Documents', 'fluister-fixtures');

export const modelDir = (id) => join(DEV_CACHE, 'models', id);

export const PARAKEET_ID = 'parakeet-tdt-0.6b-v3-int8';
export const VAD_ID = 'silero-vad';
