// Where the spike's downloads live: the shared dev cache (SPEC §3.2), never the repository.
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SPIKE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const RESULTS_DIR = join(SPIKE_DIR, 'results');
export const REPO_DIR = resolve(SPIKE_DIR, '..', '..');

export const DEV_CACHE = process.env.FLUISTER_DEV_CACHE
  || join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'Fluister-dev', 'cache');

export const PRIVATE_FIXTURES = process.env.FLUISTER_PRIVATE_FIXTURES
  || join(homedir(), 'Documents', 'fluister-fixtures');

/** S1d's spike (Parakeet and VAD runner). Default: next to this spike once S1d is merged. */
export const S1D_DIR = process.env.S1D_DIR || join(SPIKE_DIR, '..', 's1d');

export const engineDir = (tag, variant) => join(DEV_CACHE, 'engine', tag, variant);
export const whisperModelPath = (file) => join(DEV_CACHE, 'models', 'whisper', file);
export const SCRATCH = join(DEV_CACHE, '..', 'tmp', 's1a');
