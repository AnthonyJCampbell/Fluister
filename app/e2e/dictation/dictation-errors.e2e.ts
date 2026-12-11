// SLICES S16 "Done when", the error paths of dictation.e2e.ts (split off: SPEC §8.2 allows fewer than 10 tests per
// file): no model, engine error, VAD error (the app keeps running, D29), copied fallback, copy failure.
// Same set-up as dictation.e2e.ts: test mode on fakes, a fake clock, results polled.
import { expect, test } from '@playwright/test';
import type { LaunchedApp } from '../../test-support/electron';
import { hook, launchDictationApp, messages, readLog } from './hook';

const MARKER = 'Wombatmarker';

let launched: LaunchedApp;

test.afterEach(async () => {
  await launched.close();
});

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

async function start(env: Record<string, string> = {}): Promise<void> {
  launched = await launchDictationApp(env);
  await hook(launched.app, 'setForeground', { handle: 'editor', elevated: false });
}

test('no model: a press shows model_missing and records nothing', async () => {
  await start({ FLUISTER_TEST_NO_MODEL: '1' });
  const { app } = launched;
  expect(await hook(app, 'pressHotkey', 'dictate')).toBe(true);
  await hook(app, 'advanceClock', 500);
  expect(await hook(app, 'state')).toBe('idle');
  expect(await messages(app)).toEqual(['model_missing']);
  expect(await hook(app, 'cues')).toEqual(['error']);
  const log = await readLog(launched);
  expect(log.records.some((r) => r.event === 'recording_started')).toBe(false);
  // No model, no self-test.
  expect(log.records.some((r) => r.event === 'engine_selftest')).toBe(false);
  const model = (await hook(app, 'trayItems')).find((i) => i.id === 'model');
  expect(model).toBeDefined();
});

test('engine error: its message shows, nothing is pasted, and the next dictation works', async () => {
  await start();
  const { app } = launched;
  await hook(app, 'setTranscript', 'crashed');
  await record(1000);
  await stopAndSettle();

  expect(await hook(app, 'pastedTexts')).toEqual([]);
  expect(await hook(app, 'clipboardWrites')).toEqual([]);
  expect(await messages(app)).toEqual(['transcribe_failed']);
  expect(await hook(app, 'cues')).toEqual(['start', 'stop', 'error']);
  expect(await hook(app, 'status')).toBe('error');
  const log = await readLog(launched);
  expect(log.records.some((r) => r.event === 'error' && r['code'] === 'crashed')).toBe(true);
  expect(log.records.some((r) => r.event === 'delivery')).toBe(false);

  await hook(app, 'setTranscript', `${MARKER} again.`);
  await record(1000);
  await stopAndSettle();
  expect(await hook(app, 'pastedTexts')).toHaveLength(1);
});

test('VAD error: transcribe_failed, logged as an error, the app keeps running and the next dictation works', async () => {
  await start();
  const { app } = launched;
  await hook(app, 'setTranscript', `${MARKER} lost.`);
  await hook(app, 'setVadFailure', 'push');
  await record(1000);
  await stopAndSettle();
  expect(await hook(app, 'pastedTexts')).toEqual([]);
  expect(await messages(app)).toEqual(['transcribe_failed']);
  let log = await readLog(launched);
  expect(log.records.some((r) => r.event === 'error' && r['code'] === 'transcribe_failed')).toBe(true);
  expect(log.text).not.toContain('test VAD failure'); // not our own fixed-text error: no message (rule §2.1)

  // A failing stream at creation and at the flush end the same way.
  for (const where of ['create', 'flush'] as const) {
    await hook(app, 'setVadFailure', where);
    await record(1000);
    await stopAndSettle();
    expect((await messages(app)).at(-1)).toBe('transcribe_failed');
  }
  expect(await hook(app, 'pastedTexts')).toEqual([]);

  await hook(app, 'setVadFailure', null);
  await hook(app, 'setTranscript', `${MARKER} back.`);
  await record(1000);
  await stopAndSettle();
  expect(await hook(app, 'pastedTexts')).toHaveLength(1);
  log = await readLog(launched);
  expect(log.text).not.toContain(MARKER);
});

test('copied fallback: a paste that fails copies instead, says so, notifies with a screen reader, keeps history', async () => {
  await start();
  const { app } = launched;
  await hook(app, 'setAccessibility', true);
  await hook(app, 'setPasteFails', true);
  await hook(app, 'setTranscript', `${MARKER} copied.`);
  await record(1000);
  await stopAndSettle();

  expect(await hook(app, 'pastedTexts')).toEqual([]);
  const copies = (await hook(app, 'clipboardWrites')).filter((w) => w.reason === 'copy');
  expect(copies).toHaveLength(1);
  expect(copies[0]!.text).toContain(`${MARKER} copied.`);
  expect(await messages(app)).toEqual(['copied']);
  expect(await hook(app, 'notifications')).toEqual(['copied']);
  await expect.poll(() => hook(app, 'historyCount')).toBe(1); // written after the encrypted write
  const log = await readLog(launched);
  expect(log.records.find((r) => r.event === 'delivery')?.['result']).not.toBe('pasted');
});

test('copy failure: copy_failed shows; Copy last dictation in the tray works once the clipboard is free', async () => {
  await start();
  const { app } = launched;
  await hook(app, 'setPasteFails', true);
  await hook(app, 'setClipboardBusy', true);
  await hook(app, 'setTranscript', `${MARKER} busy.`);
  await record(1000);
  await stopAndSettle();
  expect(await messages(app)).toEqual(['copy_failed']);
  expect((await hook(app, 'clipboardWrites')).filter((w) => w.reason === 'copy')).toEqual([]);
  const before = (await hook(app, 'clipboardWrites')).length;

  await hook(app, 'setClipboardBusy', false);
  await app.evaluate((_e, key) => {
    const shell = (globalThis as unknown as Record<string, { clickTrayItem(l: string): void }>)[key]!;
    shell.clickTrayItem('Copy last dictation');
  }, '__fluisterShell');
  await expect
    .poll(async () => (await hook(app, 'clipboardWrites')).slice(before).map((w) => w.reason))
    .toEqual(['copy']);
  expect((await hook(app, 'clipboardWrites'))[before]!.text).toContain(`${MARKER} busy.`);
  expect((await messages(app)).at(-1)).toBe('copied');
});
