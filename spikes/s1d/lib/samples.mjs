// Public audio used by the spike. Nothing here is committed: it all lives in the dev cache.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DEV_CACHE, SPIKE_DIR } from './paths.mjs';

export const SAMPLE_DIR = join(DEV_CACHE, 'samples-s1d');
const WHISPER_COMMIT = '7395c70a748753e3800b63e3422a2b558a097c80'; // the repository's submodule commit

export const JFK_TEXT = 'And so my fellow Americans ask not what your country can do for you ask what you can do for your country';

export async function download(url, target) {
  if (existsSync(target)) return target;
  const res = await fetch(url, { headers: { 'user-agent': 'fluister-spike' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} while downloading ${target}`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  return target;
}

/** jfk.wav: the copy S2 will add, the checked-out submodule, or a download of the same commit. */
export async function jfkPath() {
  const local = [
    join(SPIKE_DIR, '..', '..', 'app', 'fixtures', 'audio', 'jfk.wav'),
    join(SPIKE_DIR, '..', '..', 'vendor', 'whisper.cpp', 'samples', 'jfk.wav'),
  ].find(existsSync);
  return local ?? download(
    `https://raw.githubusercontent.com/ggml-org/whisper.cpp/${WHISPER_COMMIT}/samples/jfk.wav`,
    join(SAMPLE_DIR, 'jfk.wav'),
  );
}

/** The first `count` test clips of google/fleurs (CC-BY-4.0) for one language, with reference text. */
export async function fleursClips(config, count) {
  const index = join(SAMPLE_DIR, `fleurs-${config}-${count}.json`);
  if (!existsSync(index)) {
    const url = `https://datasets-server.huggingface.co/rows?dataset=google/fleurs&config=${config}&split=test&offset=0&length=${count}`;
    const res = await fetch(url, { headers: { 'user-agent': 'fluister-spike' } });
    if (!res.ok) throw new Error(`HTTP ${res.status} from the FLEURS rows API`);
    const { rows } = await res.json();
    const clips = [];
    for (const [i, { row }] of rows.entries()) {
      const file = join(SAMPLE_DIR, `fleurs-${config}-${i}.wav`);
      await download(row.audio[0].src, file);
      clips.push({ name: `${config}-${i}`, id: row.id, file, text: row.raw_transcription });
    }
    writeFileSync(index, JSON.stringify(clips, null, 2));
  }
  return JSON.parse(readFileSync(index, 'utf8'));
}

/** Mono float samples to a 16-bit WAV file, for generated test audio. */
export function writeWav16(path, samples, sampleRate = 16000) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0, 'latin1');
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVEfmt ', 8, 'latin1');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'latin1');
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, buf);
  return path;
}
