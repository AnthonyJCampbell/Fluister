// SPEC §8.5 privacy test (required; SLICES S16 "Done when"). A fake dictation produces a unique marker, another sits on
// the fake clipboard, a third is in an engine error message. They run through success, empty, engine error, timeout,
// cancel, failed paste and corrupt history. Then the test root (settings, history, logs including rotated ones,
// audio, temp, crash dumps), stdout/stderr, the main console and the renderer consoles are searched: no marker in
// plain text, no .wav left. With history off, no history file exists.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type ConsoleMessage } from '@playwright/test';
import type { LaunchedApp } from '../../test-support/electron';
import { hook, launchDictationApp } from './hook';

const TEXT_MARKER = 'Narwhalprivacytext';
const CLIPBOARD_MARKER = 'Pangolinclipboard';
const ERROR_MARKER = 'Axolotlengineerror';
const MARKERS = [TEXT_MARKER, CLIPBOARD_MARKER, ERROR_MARKER];

let launched: LaunchedApp;
let output = '';

test.beforeEach(async () => {
  output = '';
  launched = await launchDictationApp();
  const proc = launched.app.process();
  proc.stdout?.on('data', (d: Buffer) => (output += d.toString()));
  proc.stderr?.on('data', (d: Buffer) => (output += d.toString()));
  const onConsole = (m: ConsoleMessage) => (output += `${m.text()}\n`);
  launched.app.on('console', onConsole);
  for (const page of launched.app.windows()) page.on('console', onConsole);
  launched.app.on('window', (page) => page.on('console', onConsole));
  await hook(launched.app, 'setForeground', { handle: 'editor', elevated: false });
  await hook(launched.app, 'setClipboard', `${CLIPBOARD_MARKER} the user's own clipboard`);
});

test.afterEach(async () => {
  await launched.close();
});

async function dictate(): Promise<void> {
  const { app } = launched;
  expect(await hook(app, 'pressHotkey', 'dictate')).toBe(true);
  await hook(app, 'advanceClock', 1200);
  await hook(app, 'pressHotkey', 'dictate');
  await expect
    .poll(async () => {
      await hook(app, 'advanceClock', 100);
      return hook(app, 'state');
    })
    .toBe('idle');
}

/** Every file below `dir`, recursively. */
async function files(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await files(full)));
    else out.push(full);
  }
  return out;
}

/** A marker in plain text, as UTF-8 or UTF-16 (Chromium writes some files in UTF-16). */
function contains(bytes: Buffer, marker: string): boolean {
  return bytes.includes(Buffer.from(marker, 'utf8')) || bytes.includes(Buffer.from(marker, 'utf16le'));
}

async function searchRoot(): Promise<{ hits: string[]; wavs: string[] }> {
  const hits: string[] = [];
  const all = await files(launched.root);
  for (const file of all) {
    const bytes = await readFile(file).catch(() => Buffer.alloc(0));
    for (const m of MARKERS) if (contains(bytes, m)) hits.push(`${path.relative(launched.root, file)}: ${m}`);
  }
  return { hits, wavs: all.filter((f) => f.toLowerCase().endsWith('.wav')) };
}

test('no marker reaches disk, logs, stdout/stderr or consoles through every outcome', async () => {
  const { app } = launched;

  // success
  await hook(app, 'setTranscript', `${TEXT_MARKER} success.`);
  await dictate();
  expect((await hook(app, 'pastedTexts')).join(' ')).toContain(TEXT_MARKER);
  // empty: the microphone hears nothing
  await hook(app, 'setMicSpeaking', false);
  await dictate();
  await hook(app, 'setMicSpeaking', true);
  // engine error, with the marker in a thrown error's message
  await hook(app, 'setEngineThrows', `${ERROR_MARKER} from the engine`);
  await dictate();
  await hook(app, 'setEngineThrows', null);
  // engine error code, and the marker in a VAD error message
  await hook(app, 'setVadFailure', 'push', `${ERROR_MARKER} from the VAD`);
  await dictate();
  await hook(app, 'setVadFailure', null);
  await hook(app, 'setTranscript', 'crashed');
  await dictate();
  // timeout
  await hook(app, 'setTranscript', 'timeout');
  await dictate();
  // cancel
  await hook(app, 'setTranscript', `${TEXT_MARKER} cancelled.`);
  expect(await hook(app, 'pressHotkey', 'dictate')).toBe(true);
  await hook(app, 'advanceClock', 1000);
  await hook(app, 'pressHotkey', 'cancel');
  // failed paste → copied
  await hook(app, 'setPasteFails', true);
  await hook(app, 'setTranscript', `${TEXT_MARKER} copied.`);
  await dictate();
  await hook(app, 'setPasteFails', false);
  await expect.poll(() => hook(app, 'historyCount')).toBe(2); // the pasted and the copied one
  // corrupt history
  await hook(app, 'corruptHistory');
  await hook(app, 'setTranscript', `${TEXT_MARKER} after corrupt history.`);
  await dictate();
  await hook(app, 'flushLogs');

  // The history file exists and is encrypted: the marker is not in it in plain text (checked with the rest below).
  const historyFile = path.join(launched.root, 'userData', 'v2', 'history.bin');
  expect((await readFile(historyFile)).length).toBeGreaterThan(0);

  const { hits, wavs } = await searchRoot();
  expect(hits).toEqual([]);
  expect(wavs).toEqual([]);
  for (const m of MARKERS) expect(output, m).not.toContain(m);
  // The log saw every outcome.
  const log = await readFile(path.join(launched.root, 'logs', 'fluister.log'), 'utf8');
  for (const code of ['crashed', 'transcribe_failed', 'timeout']) expect(log).toContain(code);
});

test('with history off no history file exists, and nothing else holds the text', async () => {
  const { app } = launched;
  await hook(app, 'setTranscript', `${TEXT_MARKER} one.`);
  await dictate();
  const historyFile = path.join(launched.root, 'userData', 'v2', 'history.bin');
  await expect.poll(async () => (await readFile(historyFile).catch(() => null)) !== null).toBe(true);

  await hook(app, 'setHistoryLimit', 0);
  await expect.poll(async () => (await readFile(historyFile).catch(() => null)) === null).toBe(true);
  await hook(app, 'setTranscript', `${TEXT_MARKER} two.`);
  await dictate();
  expect(await hook(app, 'pastedTexts')).toHaveLength(2);
  expect(await hook(app, 'historyCount')).toBe(0);
  await hook(app, 'flushLogs');
  const names = (await files(path.join(launched.root, 'userData', 'v2'))).map((f) => path.basename(f));
  expect(names.filter((n) => n.startsWith('history'))).toEqual([]);
  expect((await searchRoot()).hits).toEqual([]);
});
