// S16a walking skeleton: the whole dictation flow end to end on fakes (SPEC §3.4, §4.1, §4.4.2): the fake
// Platform, engine, VAD and recorder; the real state machine (S6) and pipeline (S30); a stub overlay; a fake clock
// moved by the test. No waitForTimeout: time moves only through advanceClock, and results are polled.
import { expect, test } from '@playwright/test';
import type { LaunchedApp } from '../../test-support/electron';
import { hook, launchDictationApp, messages, readLog } from './hook';

/** Unique text the fake engine returns; it must reach the paste and never the log (rule §2.1). */
const MARKER = 'Quokkamarker';

let launched: LaunchedApp;

test.beforeEach(async () => {
  launched = await launchDictationApp();
});

test.afterEach(async () => {
  await launched.close();
});

/** Starts a dictation and lets the fake microphone run for `ms`. */
async function record(ms: number): Promise<void> {
  expect(await hook(launched.app, 'pressHotkey', 'dictate')).toBe(true);
  await hook(launched.app, 'advanceClock', ms);
  expect(await hook(launched.app, 'state')).toBe('recording');
}

async function stopAndSettle(): Promise<void> {
  await hook(launched.app, 'pressHotkey', 'dictate');
  await expect
    .poll(async () => {
      await hook(launched.app, 'advanceClock', 100);
      return hook(launched.app, 'state');
    })
    .toBe('idle');
}

test('happy path: press, speak, press again → the text is pasted and Done shows', async () => {
  const { app } = launched;
  await hook(app, 'setTranscript', `${MARKER} says hello.`);
  await record(1500);
  const shown = await hook(app, 'overlayViews');
  expect(shown.some((v) => v.kind === 'recording')).toBe(true);
  // Esc is registered only while recording or transcribing.
  await stopAndSettle();

  const pasted = await hook(app, 'pastedTexts');
  expect(pasted).toHaveLength(1);
  expect(pasted[0]).toContain(`${MARKER} says hello.`);
  const writes = await hook(app, 'clipboardWrites');
  expect(writes.map((w) => w.reason)).toEqual(['paste', 'restore']);
  expect(await messages(app)).toEqual(['done']);
  const views = await hook(app, 'overlayViews');
  expect(views.some((v) => v.kind === 'writing')).toBe(true);
  // Done hides itself after 1.5 s.
  await hook(app, 'advanceClock', 1600);
  expect((await hook(app, 'overlayViews')).at(-1)).toEqual({ kind: 'hidden' });
  // Esc was released again.
  expect(await hook(app, 'pressHotkey', 'cancel')).toBe(false);

  const log = await readLog(launched);
  const events = log.records.map((r) => r.event);
  for (const e of [
    'settings_loaded',
    'engine_selftest',
    'hotkey_registered',
    'recording_started',
    'recording_first_frame',
    'transcription_started',
    'recording_stopped',
    'delivery',
  ]) {
    expect(events, e).toContain(e);
  }
  expect(log.records.find((r) => r.event === 'engine_selftest')?.['ok']).toBe(true);
  expect(log.records.find((r) => r.event === 'delivery')?.['result']).toBe('pasted');
  expect(log.text).not.toContain(MARKER);
});

test('Esc while recording cancels: nothing pasted, Cancelled shows, Esc is released', async () => {
  const { app } = launched;
  await hook(app, 'setTranscript', MARKER);
  await record(1000);
  expect(await hook(app, 'pressHotkey', 'cancel')).toBe(true);
  expect(await hook(app, 'state')).toBe('idle');
  await hook(app, 'advanceClock', 500);

  expect(await hook(app, 'pastedTexts')).toEqual([]);
  expect(await hook(app, 'clipboardWrites')).toEqual([]);
  expect(await messages(app)).toEqual(['cancelled']);
  expect(await hook(app, 'pressHotkey', 'cancel')).toBe(false);
  const log = await readLog(launched);
  expect(log.records.find((r) => r.event === 'recording_stopped')?.['reason']).toBe('escape');
  expect(log.text).not.toContain(MARKER);
});

test('a press while writing shows busy and does not start a second dictation', async () => {
  const { app } = launched;
  await hook(app, 'setTranscript', `${MARKER} once.`);
  await record(1000);
  // Both presses in one turn of the main process: the second lands while the first is still transcribing.
  const states = await app.evaluate((_e, key) => {
    const h = (globalThis as unknown as Record<string, { pressHotkey(id: string): boolean; state(): string }>)[key]!;
    h.pressHotkey('dictate');
    const afterStop = h.state();
    h.pressHotkey('dictate');
    return [afterStop, h.state()];
  }, '__fluisterTest');
  expect(states).toEqual(['transcribing', 'transcribing']);
  await expect
    .poll(async () => {
      await hook(app, 'advanceClock', 100);
      return hook(app, 'state');
    })
    .toBe('idle');

  expect(await messages(app)).toEqual(['busy', 'done']);
  // Busy stays up over the writing progress, and nothing is hidden between it and Done.
  const views = await hook(app, 'overlayViews');
  expect(views.map((v) => (v.kind === 'message' ? v.code : v.kind))).toEqual(['recording', 'writing', 'busy', 'done']);
  expect(await hook(app, 'pastedTexts')).toHaveLength(1);
  const log = await readLog(launched);
  expect(log.records.filter((r) => r.event === 'recording_started')).toHaveLength(1);
});

test('an engine error shows its message and pastes nothing', async () => {
  const { app } = launched;
  await hook(app, 'setTranscript', 'crashed');
  await record(1000);
  await stopAndSettle();

  expect(await hook(app, 'pastedTexts')).toEqual([]);
  expect(await hook(app, 'clipboardWrites')).toEqual([]);
  expect(await messages(app)).toEqual(['transcribe_failed']);
  const log = await readLog(launched);
  expect(log.records.some((r) => r.event === 'error' && r['code'] === 'crashed')).toBe(true);
  expect(log.records.some((r) => r.event === 'delivery')).toBe(false);

  // The next dictation works again.
  await hook(app, 'setTranscript', `${MARKER} again.`);
  await record(1000);
  await stopAndSettle();
  expect(await hook(app, 'pastedTexts')).toHaveLength(1);
});

test('live segments: a pause while recording sends a segment to the engine before the key is pressed again', async () => {
  const { app } = launched;
  await hook(app, 'setTranscript', `${MARKER} part.`);
  await hook(app, 'setMicSpeaking', true);
  await record(3600); // more than 3 s of speech…
  await hook(app, 'setMicSpeaking', false);
  await hook(app, 'advanceClock', 1000); // …then a pause of more than 500 ms
  await hook(app, 'setMicSpeaking', true);

  // The engine is already working while the user is still recording.
  await expect
    .poll(async () => {
      await hook(app, 'advanceClock', 100);
      return hook(app, 'engineCalls');
    })
    .toContain('recording');
  expect(await hook(app, 'state')).toBe('recording');
  let log = await readLog(launched);
  expect(log.records.filter((r) => r.event === 'segment_transcribed').length).toBeGreaterThanOrEqual(1);

  await hook(app, 'advanceClock', 1000);
  await stopAndSettle();
  const calls = await hook(app, 'engineCalls');
  expect(calls.length).toBeGreaterThanOrEqual(2); // the live segment, then the tail at release
  const pasted = await hook(app, 'pastedTexts');
  expect(pasted).toHaveLength(1);
  expect(pasted[0]).toContain(MARKER);
  log = await readLog(launched);
  expect(log.records.find((r) => r.event === 'transcription_started')?.['liveSegments']).toBe(true);
  expect(log.text).not.toContain(MARKER);
});
