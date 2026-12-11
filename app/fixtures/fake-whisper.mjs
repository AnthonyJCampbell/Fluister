#!/usr/bin/env node
// Fake whisper-cli for engine-adjacent tests (SPEC §8.3): records its arguments and can sleep, print progress, fail
// or hang. It never reads the audio and never writes a file except the arguments log the test asks for.
//
// Environment (all optional):
//   FAKE_WHISPER_ARGS_FILE  append one JSON line per run: { argv, cwd, ggmlVars } (ggmlVars: names of GGML_* variables)
//   FAKE_WHISPER_MODE       ok (default) | fail (exit 1 with an error on stderr) | hang (never exits by itself)
//   FAKE_WHISPER_SLEEP_MS   wait this long before answering
//   FAKE_WHISPER_PROGRESS   1: print progress lines (0..100 %) to stderr while "working"
//   FAKE_WHISPER_TEXT       the transcript (default: a sentence from jfk.wav); sentences become segments
//   FAKE_WHISPER_EXIT_CODE  exit code for mode fail (default 1)
//
// Output imitates whisper-cli's default text output: one "[hh:mm:ss.mmm --> hh:mm:ss.mmm]  text" line per segment on
// stdout, UTF-8. `--version` prints a version line and exits.
import { appendFileSync } from 'node:fs';

const DEFAULT_TEXT =
  'And so my fellow Americans, ask not what your country can do for you, ask what you can do for your country.';
const env = process.env;
const argv = process.argv.slice(2);

if (env.FAKE_WHISPER_ARGS_FILE) {
  const ggmlVars = Object.keys(env)
    .filter((k) => k.toUpperCase().startsWith('GGML_'))
    .sort();
  appendFileSync(env.FAKE_WHISPER_ARGS_FILE, `${JSON.stringify({ argv, cwd: process.cwd(), ggmlVars })}\n`, 'utf8');
}

if (argv.includes('--version')) {
  process.stdout.write('whisper.cpp fake 0.0.0 (fluister test fixture)\n');
  process.exit(0);
}

const mode = env.FAKE_WHISPER_MODE ?? 'ok';
const sleepMs = Number(env.FAKE_WHISPER_SLEEP_MS ?? 0) || 0;
const progress = env.FAKE_WHISPER_PROGRESS === '1';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function work(ms) {
  const steps = progress ? 4 : 1;
  for (let i = 1; i <= steps; i++) {
    await sleep(ms / steps);
    if (progress)
      process.stderr.write(`whisper_print_progress_callback: progress = ${Math.round((i / steps) * 100)}%\n`);
  }
}

function stamp(ms) {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

async function main() {
  if (mode === 'hang') {
    if (progress) process.stderr.write('whisper_print_progress_callback: progress = 0%\n');
    setInterval(() => undefined, 1 << 30);
    return;
  }
  await work(sleepMs);
  if (mode === 'fail') {
    process.stderr.write('error: failed to initialize whisper context\n');
    process.exit(Number(env.FAKE_WHISPER_EXIT_CODE ?? 1) || 1);
  }
  const text = env.FAKE_WHISPER_TEXT ?? DEFAULT_TEXT;
  const sentences =
    text
      .match(/[^.!?]+[.!?]*/g)
      ?.map((s) => s.trim())
      .filter(Boolean) ?? [];
  let at = 0;
  for (const sentence of sentences) {
    const ms = Math.max(500, sentence.length * 60);
    process.stdout.write(`[${stamp(at)} --> ${stamp(at + ms)}]   ${sentence}\n`);
    at += ms;
  }
}

await main();
