// Everything downloaded lives in the shared dev cache (SPEC §3.2), never in the repository.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SPIKE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DEV_CACHE = process.env.FLUISTER_DEV_CACHE || join(process.env.LOCALAPPDATA, 'Fluister-dev', 'cache');
export const ROOT = join(DEV_CACHE, 's1c');
export const MODELS = join(ROOT, 'ggml'); // ggml models plus the OpenVINO encoders beside them
export const SAMPLES = join(ROOT, 'samples');
export const CI = join(ROOT, 'ci'); // one folder per CI artifact
export const CPU_BUILD = join(ROOT, 'whisper-cpu');

export const WHISPER_COMMIT = '5eaee0cc9024eb9e9a99469199920c8b7f5cb9ec'; // release b5907
export const WHISPER_MODELS = { base: 'ggml-base-q5_1.bin', small: 'ggml-small-q5_1.bin', turbo: 'ggml-large-v3-turbo-q5_0.bin' };
// whisper.cpp's own Parakeet runner, from the official ggml-org conversion.
export const PARAKEET_GGML = 'ggml-parakeet-tdt-0.6b-v3-q8_0.bin';
export const ENCODERS ={ base: 'base', small: 'small', turbo: 'large-v3-turbo' };
