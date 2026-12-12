// node smoke.mjs [model-id] [wav]: one server run and one cli run, to prove the drivers work. Not a timing.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEV_CACHE, RESULTS_DIR, engineDir, whisperModelPath } from './lib/paths.mjs';
import { readWav16k } from './lib/wav.mjs';
import { cliEngine, startServer } from './lib/whisper.mjs';
import { WHISPER_MODELS } from './fetch-models.mjs';

const id = process.argv[2] ?? 'base-q5_1';
const wav = process.argv[3] ?? join(DEV_CACHE, 'samples-s1d', 'jfk.wav');
const { tag } = JSON.parse(readFileSync(join(RESULTS_DIR, 'engine.json'), 'utf8'));
const exeDir = join(engineDir(tag, 'cpu'), 'Release');
const model = whisperModelPath(WHISPER_MODELS[id]);
const audio = readWav16k(wav);

const server = await startServer({ exeDir, model });
try {
  const r = await server.transcribe(audio, { language: 'en' });
  console.log('server:', r.text, JSON.stringify(r.transcript.segments[0]), r.transcript.language);
} finally {
  await server.stop();
}
const cli = cliEngine({ exeDir, model });
const c = await cli.transcribe(audio, { language: 'en' });
console.log('cli:   ', c.text);
