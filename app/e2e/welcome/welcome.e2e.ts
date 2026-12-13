// S19 Done when: the welcome is shown only on first run; choices are saved; the practice box receives a fake dictation.
// The store is read back through the harness, not the page. No real keys, microphone or paste leave the test window.
import { expect, test } from '@playwright/test';
import { welcome as t } from '../../packages/core/src/strings/welcome';
import { launchWelcome, type LaunchedWelcome } from './launch';

let w: LaunchedWelcome;
test.afterEach(async () => {
  await w.close();
});

test('shown on first run with the defaults and the sign-in choice ticked', async () => {
  w = await launchWelcome();
  const page = w.page!;
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.title);
  await expect(page.getByRole('combobox', { name: t.language })).toHaveValue('en');
  await expect(page.locator('kbd')).toHaveText(['Ctrl', 'Shift', 'Space']);
  await expect(page.getByRole('switch', { name: t.launchAtLogin })).toBeChecked();
  expect(await w.call('windowCount')).toBe(1);
});

test('not shown when the first run is done', async () => {
  w = await launchWelcome({ firstRunDone: true });
  expect(await w.call('windowCount')).toBe(0);
  expect(w.app.windows()).toHaveLength(0);
});

test('language is saved at once; Done saves the sign-in choice and firstRunDone, then closes', async () => {
  w = await launchWelcome();
  const page = w.page!;
  await page.getByRole('combobox', { name: t.language }).selectOption('nl');
  await expect.poll(async () => (await w.call('settings')).speech.language).toBe('nl');
  expect((await w.call('settings')).firstRunDone).toBe(false);
  await page.getByRole('switch', { name: t.launchAtLogin }).uncheck();
  await page.getByRole('button', { name: t.done }).click();
  await expect.poll(async () => (await w.call('settings')).firstRunDone).toBe(true);
  const saved = await w.call('settings');
  expect(saved.launchAtLogin).toBe(false);
  expect(saved.speech.language).toBe('nl');
  await expect.poll(() => w.call('windowCount')).toBe(0);
});

test('Done with the box ticked turns launch at sign-in on', async () => {
  w = await launchWelcome();
  await w.page!.getByRole('button', { name: t.done }).click();
  await expect.poll(async () => (await w.call('settings')).launchAtLogin).toBe(true);
  expect(await w.call('events')).toContain('startup:true');
});

test('a changed shortcut is applied and saved; shortcuts are suspended while capturing', async () => {
  w = await launchWelcome();
  const page = w.page!;
  await page.getByRole('button', { name: t.change }).click();
  await expect.poll(() => w.call('events')).toContain('suspend');
  await page.keyboard.press('Control+Alt+KeyD');
  await expect
    .poll(async () => (await w.call('settings')).shortcut.combo)
    .toEqual({ mods: ['ctrl', 'alt'], key: 'KeyD' });
  await expect(page.locator('kbd')).toHaveText(['Ctrl', 'Alt', 'D']);
  await expect.poll(() => w.call('events')).toContain('resume');
});

test('the practice box receives a fake dictation', async () => {
  w = await launchWelcome();
  const box = w.page!.getByRole('textbox', { name: t.practice });
  await box.click();
  await w.call('fakeDictation', 'Hello from the practice box.');
  await expect(box).toHaveValue('Hello from the practice box.');
});
