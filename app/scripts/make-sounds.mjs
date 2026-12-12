// npm run make:sounds: the four original cues (start, stop, done, error; SPEC §5.6) as 16-bit mono WAV files in
// packages/desktop/assets/sounds/. Deterministic: a second run writes the same bytes.
// The app plays the cues from the recorder window, which synthesises the same samples itself (S14's cues.ts, the
// single source of the tones), so nothing is fetched or decoded at run time. These files are the listenable copy of
// those cues, made from that same code. Generated, never committed: the repository ignores *.wav (rule §2.3).
// Usage: node scripts/make-sounds.mjs [--out <folder>] [--check]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DESKTOP_DIR } from './lib/run.mjs';

const SAMPLE_RATE = 48000;
const CUES = ['start', 'stop', 'done', 'error'];

/** A RIFF/WAVE file: PCM, 16-bit, mono. */
export function wav(samples, sampleRate) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    data.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export async function makeSounds() {
  // packages/desktop has no "type" field (not this script's file to change), so Node notes that it reparses cues.ts
  // as a module. That note is expected here; every other warning still prints.
  process.removeAllListeners('warning');
  process.on('warning', (w) => {
    if (w.code !== 'MODULE_TYPELESS_PACKAGE_JSON') console.warn(w);
  });
  // Node runs the TypeScript file directly (type stripping): the same code the recorder page runs.
  const { cueSamples, MAX_CUE_MS } = await import(
    pathToFileURL(path.join(DESKTOP_DIR, 'src', 'recorder', 'cues.ts')).href
  );
  const files = new Map();
  for (const name of CUES) {
    const samples = cueSamples(name, SAMPLE_RATE);
    if ((samples.length / SAMPLE_RATE) * 1000 > MAX_CUE_MS)
      throw new Error(`cue ${name} is longer than ${MAX_CUE_MS} ms`);
    files.set(`${name}.wav`, wav(samples, SAMPLE_RATE));
  }
  return files;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const outFlag = process.argv.indexOf('--out');
  const outDir =
    outFlag >= 0 ? path.resolve(process.argv[outFlag + 1] ?? '') : path.join(DESKTOP_DIR, 'assets', 'sounds');
  const check = process.argv.includes('--check');
  const files = await makeSounds();
  let stale = 0;
  for (const [name, data] of files) {
    const file = path.join(outDir, name);
    if (check) {
      let current = null;
      try {
        current = readFileSync(file);
      } catch {
        // missing
      }
      if (current === null || !current.equals(data)) {
        console.error(`make:sounds: ${name} is missing or out of date`);
        stale++;
      }
      continue;
    }
    mkdirSync(outDir, { recursive: true });
    writeFileSync(file, data);
  }
  if (check) process.exit(stale === 0 ? 0 : 1);
  console.log(`make:sounds: wrote ${files.size} files to ${outDir}`);
}
