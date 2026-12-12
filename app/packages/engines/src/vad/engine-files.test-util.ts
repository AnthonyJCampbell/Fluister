// Test helpers for the real sherpa-onnx tests: model files from the dev cache (SPEC §3.2) and a WAV reader.
// Only *.test.ts files import this.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The dev cache of SPEC §3.2 (same rule as scripts/fetch-models.mjs). */
export function devCacheDir(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const override = env['FLUISTER_DEV_CACHE'];
  if (override !== undefined && override !== '') return override;
  return path.join(env['LOCALAPPDATA'] ?? path.join(os.homedir(), '.cache'), 'Fluister-dev', 'cache');
}

/** `<cache>/models/<id>/<file>`, or null when it is not there (run `npm run fetch:models`). */
export function cachedModelFile(id: string, file: string): string | null {
  const p = path.join(devCacheDir(), 'models', id, file);
  return existsSync(p) ? p : null;
}

export const PARAKEET_ID = 'parakeet-tdt-0.6b-v3-int8';
export const PARAKEET_FILES = ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'] as const;
export const VAD_ID = 'silero-vad';
/** A readable file to give a stand-in Vad as its model: SherpaVad refuses a path it cannot read. */
export const STUB_VAD_MODEL = fileURLToPath(import.meta.url);

/** Root of the cached models, if Parakeet and the VAD are both complete there. */
export function cachedSpeechModels(): { root: string; vad: string } | null {
  const vad = cachedModelFile(VAD_ID, 'silero_vad.onnx');
  if (vad === null || PARAKEET_FILES.some((f) => cachedModelFile(PARAKEET_ID, f) === null)) return null;
  return { root: path.join(devCacheDir(), 'models'), vad };
}

/** The real sherpa-onnx-node module (a dependency of packages/desktop, hoisted by npm workspaces). */
export function loadSherpa<T>(): T {
  return createRequire(import.meta.url)('sherpa-onnx-node') as T;
}

/** 16-bit PCM WAV → 16 kHz mono Int16Array (mixes channels, resamples linearly if needed). */
export function readWav16k(file: string): Int16Array {
  const b = readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let at = 12;
  let channels = 0;
  let rate = 0;
  let bits = 0;
  let data: Buffer | null = null;
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === 'fmt ') {
      channels = b.readUInt16LE(body + 2);
      rate = b.readUInt32LE(body + 4);
      bits = b.readUInt16LE(body + 14);
    } else if (id === 'data') {
      data = b.subarray(body, Math.min(b.length, body + size));
    }
    at = body + size + (size % 2);
  }
  if (data === null || bits !== 16 || channels < 1) throw new Error('only 16-bit PCM WAV is supported');
  const frames = Math.floor(data.length / (2 * channels));
  const mono = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += data.readInt16LE((i * channels + c) * 2);
    mono[i] = sum / channels;
  }
  if (rate === 16000) return Int16Array.from(mono, (x) => Math.round(x));
  // The same resampler S1d used (spikes/s1d/lib/wav.mjs), so results compare with its report.
  const { LinearResampler } = loadSherpa<{
    LinearResampler: new (
      from: number,
      to: number,
    ) => {
      resample(s: Float32Array, flush: boolean, external: boolean): Float32Array;
    };
  }>();
  const out = new LinearResampler(rate, 16000).resample(
    Float32Array.from(mono, (x) => x / 32768),
    true,
    false,
  );
  return Int16Array.from(out, (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32768))));
}

/** Word error rate: word-level edit distance over the reference length, ignoring case and punctuation. */
export function wordErrorRate(reference: string, hypothesis: string): number {
  const words = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFC')
      .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
      .split(/\s+/)
      .filter(Boolean);
  const r = words(reference);
  const h = words(hypothesis);
  if (r.length === 0) return h.length === 0 ? 0 : 1;
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (r[i - 1] === h[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[h.length]! / r.length;
}
