// S18 Done when: every control changes the stored setting. The harness holds an in-memory store behind the real
// window, IPC and preload; each test reads the store back through the harness, not the page.
import { expect, test } from '@playwright/test';
import { settings as t } from '../../packages/core/src/strings/settings';
import { launchSettings, type LaunchedSettings } from './launch';

let s: LaunchedSettings;
test.beforeEach(async () => {
  s = await launchSettings();
});
test.afterEach(async () => {
  await s.close();
});

const go = (name: string) => s.page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
const stored = () => s.call('settings');

test('navigation shows the seven pages, and moves focus to the h1', async () => {
  const nav = s.page.getByRole('navigation', { name: t.navLabel });
  await expect(nav.getByRole('button')).toHaveText([
    t.pages.general,
    t.pages.speech,
    t.pages.microphone,
    t.pages.text,
    t.pages.models,
    t.pages.history,
    t.pages.about,
  ]);
  await go(t.pages.speech);
  await expect(s.page.getByRole('heading', { level: 1 })).toHaveText(t.pages.speech);
  await expect(s.page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(s.page.getByRole('button', { name: t.pages.speech, exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('History: navigating there focuses the h1 and lists a seeded dictation over the real preload', async () => {
  await s.app.evaluate(() => {
    const harness = (globalThis as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[
      '__settingsHarness'
    ]!;
    harness['addHistory']!({
      id: 'id-1',
      time: Date.now(),
      text: 'seeded dictation',
      durationMs: 1200,
      language: 'en',
      model: 'whisper-base',
      outcome: 'pasted',
    });
  });
  await go(t.pages.history);
  await expect(s.page.getByRole('heading', { level: 1 })).toHaveText(t.pages.history);
  await expect(s.page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(s.page.getByText('seeded dictation')).toBeVisible();
});

test('General: mode, tap threshold, sign-in, sounds and overlay position are stored', async () => {
  await s.page.getByRole('combobox', { name: t.general.mode }).selectOption('hold');
  await expect.poll(async () => (await stored()).shortcut.mode).toBe('hold');
  const tap = s.page.getByRole('spinbutton', { name: t.general.tapThreshold });
  await tap.fill('500');
  await tap.press('Tab');
  await expect.poll(async () => (await stored()).shortcut.tapThresholdMs).toBe(500);
  await s.page.getByRole('switch', { name: t.general.launchAtLogin }).click();
  await expect.poll(async () => (await stored()).launchAtLogin).toBe(true);
  expect(await s.call('events')).toContain('startup:true');
  await s.page.getByRole('switch', { name: t.general.sounds }).click();
  await expect.poll(async () => (await stored()).sounds).toBe(false);
  await s.page.getByRole('combobox', { name: t.general.overlay }).selectOption('nearPointer');
  await expect.poll(async () => (await stored()).overlay.position).toBe('nearPointer');
});

test('General: a failed sign-in change is not stored and the page says so', async () => {
  await s.call('setStartupFails', true);
  await s.page.getByRole('switch', { name: t.general.launchAtLogin }).click();
  await expect(s.page.getByRole('alert')).toContainText(t.saveFailed);
  expect((await stored()).launchAtLogin).toBe(false);
});

test('Speech: language, fallback, quality and live segments are stored', async () => {
  await s.call('setModel', 'small-q5_1');
  await go(t.pages.speech);
  await s.page.getByRole('combobox', { name: t.speech.language }).selectOption('nl');
  await expect.poll(async () => (await stored()).speech.language).toBe('nl');
  await s.page.getByRole('combobox', { name: t.speech.autoFallback }).selectOption('nl');
  await expect.poll(async () => (await stored()).speech.autoFallback).toBe('nl');
  await s.page.getByRole('combobox', { name: t.speech.quality }).selectOption('accurate');
  await expect.poll(async () => (await stored()).speech.quality).toBe('accurate');
  const before = (await stored()).speech.liveSegments;
  await s.page.getByRole('switch', { name: t.speech.liveSegments }).click();
  await expect.poll(async () => (await stored()).speech.liveSegments).toBe(!before);
});

test('Speech: Quality is shown for a Whisper model only', async () => {
  await go(t.pages.speech);
  await expect(s.page.getByRole('combobox', { name: t.speech.language })).toBeVisible();
  await expect(s.page.getByRole('combobox', { name: t.speech.quality })).toHaveCount(0);
  await s.call('setModel', 'small-q5_1');
  await expect(s.page.getByRole('combobox', { name: t.speech.quality })).toBeVisible();
});

test('Microphone: the meter pauses while a dictation or a minimised window needs the microphone, then re-arms', async () => {
  await go(t.pages.microphone);
  const starts = async () => (await s.call('events')).filter((e) => e === 'meter:start').length;
  await expect.poll(starts).toBe(1);
  await s.call('level', -20);
  await expect(s.page.getByRole('meter', { name: t.microphone.level })).toHaveAttribute('aria-valuenow', '-20');
  // A dictation takes the microphone (main stops the meter), then the app is idle again.
  await s.call('setIdle', false);
  await expect(s.page.getByRole('meter', { name: t.microphone.level })).toHaveAttribute('aria-valuenow', '-60');
  await s.call('setIdle', true);
  await expect.poll(starts).toBe(2);
  // Minimising stops the meter; restoring starts it again.
  const stops = async () => (await s.call('events')).filter((e) => e === 'meter:stop').length;
  const before = await stops();
  await s.call('minimize');
  await expect.poll(stops).toBeGreaterThan(before);
  await s.call('restore');
  await expect.poll(starts).toBeGreaterThanOrEqual(3); // restore and focus may both ask; meter.start is idempotent
});

test('Microphone: revisiting the page leaves no listeners behind', async () => {
  const warnings: string[] = [];
  s.page.on('console', (m) => warnings.push(m.text()));
  s.app.process().stderr?.on('data', (d: Buffer) => warnings.push(String(d)));
  for (let i = 0; i < 15; i++) {
    await go(t.pages.microphone);
    await go(t.pages.text);
  }
  expect(warnings.filter((w) => /MaxListeners/i.test(w))).toEqual([]);
});

test('Microphone: device and silence filtering are stored; the meter follows the level and stops on leaving', async () => {
  await go(t.pages.microphone);
  await expect.poll(() => s.call('events')).toContain('meter:start');
  await s.page.getByRole('combobox', { name: t.microphone.device }).selectOption('mic-2');
  await expect
    .poll(async () => (await stored()).audio)
    .toMatchObject({ deviceId: 'mic-2', deviceLabel: 'Second microphone' });
  const vad = (await stored()).audio.vad;
  await s.page.getByRole('switch', { name: t.microphone.vad }).click();
  await expect.poll(async () => (await stored()).audio.vad).toBe(!vad);
  await s.call('level', -20);
  await expect(s.page.getByRole('meter', { name: t.microphone.level })).toHaveAttribute('aria-valuenow', '-20');
  await go(t.pages.text);
  await expect.poll(() => s.call('events')).toContain('meter:stop');
});

test('Microphone: no microphone and permission denied are shown, with the way to Windows settings', async () => {
  await s.call('setDevices', []);
  await s.call('setPermission', 'denied');
  await go(t.pages.microphone);
  await expect(s.page.getByRole('status').filter({ hasText: 'No microphone found' })).toBeVisible();
  await expect(s.page.getByRole('alert')).toContainText(t.microphone.denied);
  await expect(s.page.getByRole('button', { name: t.microphone.openPrivacy })).toBeVisible();
});

test('Text: every switch is stored', async () => {
  await go(t.pages.text);
  const cases: [string, (x: Awaited<ReturnType<typeof stored>>) => boolean][] = [
    [t.text.format, (x) => x.text.format],
    [t.text.spokenCommands, (x) => x.text.spokenCommands],
    [t.text.spokenPunctuation, (x) => x.text.spokenPunctuation],
    [t.text.tidy, (x) => x.text.tidy],
    [t.text.paragraphs, (x) => x.text.paragraphs],
    [t.text.numbers, (x) => x.text.numbers],
    [t.text.trailingSpace, (x) => x.text.trailingSpace],
    [t.text.clipboardHistory, (x) => x.paste.clipboardHistory],
  ];
  for (const [name, read] of cases) {
    const before = read(await stored());
    await s.page.getByRole('switch', { name }).click();
    await expect.poll(async () => read(await stored())).toBe(!before);
  }
});

test('Text: a word is added with Enter, given a wrong spelling, and removed', async () => {
  await go(t.pages.text);
  const w = t.text.words;
  const words = async () => (await stored()).text.words;
  const box = s.page.getByLabel(w.word);
  await expect(s.page.getByRole('button', { name: w.add, exact: true })).toBeDisabled();
  await box.fill('Fluister');
  await box.press('Enter');
  await expect.poll(words).toEqual([{ heard: '', write: 'Fluister' }]);
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('');

  await s.page.getByRole('button', { name: w.wrongLabel.replace('{write}', 'Fluister') }).click();
  const heard = s.page.getByLabel(w.heard.replace('{write}', 'Fluister'));
  await expect(heard).toBeFocused();
  const save = s.page.getByRole('button', { name: w.save, exact: true });
  await expect(save).toBeDisabled();
  await heard.fill('flow ster');
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(words).toEqual([{ heard: 'flow ster', write: 'Fluister' }]);
  await expect(s.page.getByRole('region', { name: w.title }).getByRole('listitem')).toContainText(
    w.alsoFixes.replace('{heard}', 'flow ster'),
  );
  await expect(heard).toHaveCount(0);

  await s.page.getByRole('button', { name: w.removeLabel.replace('{write}', 'Fluister') }).click();
  await expect.poll(words).toEqual([]);
  await expect(box).toBeFocused();
});

test('Text: a word that is too ordinary to fix by itself says so', async () => {
  await go(t.pages.text);
  await s.page.getByLabel(t.text.words.word).fill('US');
  await s.page.getByLabel(t.text.words.word).press('Enter');
  const list = s.page.getByRole('region', { name: t.text.words.title });
  await expect(list.getByRole('listitem')).toContainText(t.text.words.needsHeard);
});

test('About shows version and build and opens the log folder', async () => {
  await go(t.pages.about);
  await expect(s.page.getByTestId('version')).toHaveText('2.0.0-test');
  await expect(s.page.getByTestId('commit')).toHaveText('abc1234');
  await s.page.getByRole('button', { name: t.about.openLogFolder }).click();
  await expect.poll(() => s.call('events')).toContain('logfolder');
});

test('main can open a page on request', async () => {
  await s.call('show', 'microphone');
  await expect(s.page.getByRole('heading', { level: 1 })).toHaveText(t.pages.microphone);
});
