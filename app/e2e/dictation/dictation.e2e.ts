// SLICES S16 "Done when": dictation.e2e.ts on the wired app in test mode (SPEC §3.4): the fake Platform, engine, VAD
// and recorder; the real state machine (S6), pipeline (S30), VAD watch (D29), overlay model and window (S17), tray,
// settings and history files. A fake clock moved by the test: no waitForTimeout, results are polled.
// The error paths (no model, engine error, VAD error, copied fallback, copy failure) are in dictation-errors.e2e.ts,
// because SPEC §8.2 allows fewer than 10 tests per file.
import { expect, test } from '@playwright/test';
import type { LaunchedApp } from '../../test-support/electron';
import { hook, launchDictationApp, messages, readLog, shown } from './hook';

/** Unique text the fake engine returns; it must reach the paste and never the log (rule §2.1). */
const MARKER = 'Quokkamarker';

let launched: LaunchedApp;

test.beforeEach(async () => {
  launched = await launchDictationApp();
  await hook(launched.app, 'setForeground', { handle: 'editor', elevated: false });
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
  await settleToIdle();
}

async function settleToIdle(): Promise<void> {
  await expect
    .poll(async () => {
      await hook(launched.app, 'advanceClock', 100);
      return hook(launched.app, 'state');
    })
    .toBe('idle');
}

test('happy path: press, speak, press again → pasted, Done, cues, tray status, history', async () => {
  const { app } = launched;
  await hook(app, 'setTranscript', `${MARKER} says hello.`);
  await record(1500);
  expect(await hook(app, 'status')).toBe('recording');
  expect(await hook(app, 'overlayWindowCreated')).toBe(true);
  await stopAndSettle();

  const pasted = await hook(app, 'pastedTexts');
  expect(pasted).toHaveLength(1);
  expect(pasted[0]).toContain(`${MARKER} says hello.`);
  expect((await hook(app, 'clipboardWrites')).map((w) => w.reason)).toEqual(['paste', 'restore']);
  expect(await shown(app)).toEqual(['recording', 'writing', 'done']);
  expect(await hook(app, 'cues')).toEqual(['start', 'stop', 'done']);
  expect(await hook(app, 'status')).toBe('idle');
  await expect.poll(() => hook(app, 'historyCount')).toBe(1); // written after the encrypted write
  // The tray now offers Copy last dictation.
  const copy = (await hook(app, 'trayItems')).find((i) => i.id === 'copyLast');
  expect(copy?.enabled).toBe(true);
  // Done hides itself after 1.5 s; Esc was released again.
  await hook(app, 'advanceClock', 1600);
  expect((await hook(app, 'overlayViews')).at(-1)).toEqual({ kind: 'hidden' });
  expect(await hook(app, 'pressHotkey', 'cancel')).toBe(false);

  const log = await readLog(launched);
  const events = log.records.map((r) => r.event);
  for (const e of [
    'app_start',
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
  expect(log.records.find((r) => r.event === 'app_start')?.['testHook']).toBe(true);
  expect(log.records.find((r) => r.event === 'engine_selftest')?.['ok']).toBe(true);
  expect(log.records.find((r) => r.event === 'delivery')?.['result']).toBe('pasted');
  expect(log.text).not.toContain(MARKER);
});

test('tap: a second press within 250 ms is key bounce and ignored; the recording goes on', async () => {
  const { app } = launched;
  await hook(app, 'setTranscript', `${MARKER} tap.`);
  expect(await hook(app, 'pressHotkey', 'dictate')).toBe(true);
  await hook(app, 'advanceClock', 100);
  expect(await hook(app, 'pressHotkey', 'dictate')).toBe(true); // bounce
  expect(await hook(app, 'state')).toBe('recording');
  await hook(app, 'advanceClock', 1000);
  expect(await hook(app, 'state')).toBe('recording');
  await stopAndSettle();
  expect(await hook(app, 'pastedTexts')).toHaveLength(1);
  const log = await readLog(launched);
  expect(log.records.filter((r) => r.event === 'recording_started')).toHaveLength(1);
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
  await settleToIdle();

  expect(await messages(app)).toEqual(['busy', 'done']);
  // Busy shows over the writing view, and nothing is hidden between it and Done.
  expect(await shown(app)).toEqual(['recording', 'writing', 'busy', 'done']);
  expect(await hook(app, 'pastedTexts')).toHaveLength(1);
  const log = await readLog(launched);
  expect(log.records.filter((r) => r.event === 'recording_started')).toHaveLength(1);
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
  expect(await hook(app, 'historyCount')).toBe(0);
  const log = await readLog(launched);
  expect(log.records.find((r) => r.event === 'recording_stopped')?.['reason']).toBe('escape');
  expect(log.text).not.toContain(MARKER);
});

test('no length cap (D34): 3 minutes with nothing heard stops the recording by itself and delivers it', async () => {
  const { app } = launched;
  await hook(app, 'setTranscript', `${MARKER} long.`);
  await record(1500);
  // No more frames, so minutes of fake time do not mean minutes of audio: nothing is heard as speech from here.
  await hook(app, 'setMicFrames', false);
  await hook(app, 'advanceClock', 3 * 60_000 - 10_000);
  expect(await hook(app, 'state')).toBe('recording');
  expect(await messages(app)).toEqual([]);
  await hook(app, 'advanceClock', 15_000); // the next 5 s check after 3 minutes without speech
  await settleToIdle();
  expect(await messages(app)).toContain('silence_stop');
  expect(await hook(app, 'pastedTexts')).toHaveLength(1);
  const log = await readLog(launched);
  expect(log.records.find((r) => r.event === 'recording_stopped')?.['reason']).toBe('silence');
});

test('live segments: a pause while recording sends a segment to the engine before the key is pressed again', async () => {
  const { app } = launched;
  await hook(app, 'setTranscript', `${MARKER} part.`);
  await hook(app, 'setMicSpeaking', true);
  await record(6600); // more than 6 s of speech (D39)…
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
