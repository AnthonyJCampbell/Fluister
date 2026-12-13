// S18 Done when: shortcut capture. Keys are sent to the settings window only (Playwright page keyboard); nothing
// reaches another app. Shortcuts must be unregistered while capturing and registered again afterwards.
import { expect, test } from '@playwright/test';
import { messageText } from '../../packages/core/src/strings/messages';
import { settings as t } from '../../packages/core/src/strings/settings';
import { launchSettings, type LaunchedSettings } from './launch';

let s: LaunchedSettings;
test.beforeEach(async () => {
  s = await launchSettings();
});
test.afterEach(async () => {
  await s.close();
});

const change = () => s.page.getByRole('button', { name: t.general.change });

test('a valid combo is captured, registered and stored; shortcuts are off only while capturing', async () => {
  await change().click();
  await expect.poll(() => s.call('events')).toContain('suspend');
  await s.page.keyboard.down('Control');
  await s.page.keyboard.down('Alt');
  await s.page.keyboard.press('KeyJ');
  await s.page.keyboard.up('Alt');
  await s.page.keyboard.up('Control');
  await expect
    .poll(async () => (await s.call('settings')).shortcut.combo)
    .toEqual({ mods: ['ctrl', 'alt'], key: 'KeyJ' });
  const events = await s.call('events');
  expect(events).toContain('apply:dictate:ctrl+alt+KeyJ');
  expect(events.indexOf('suspend')).toBeLessThan(events.indexOf('resume'));
  await expect(change()).toBeFocused();
  await expect(s.page.locator('kbd')).toHaveText(['Ctrl', 'Alt', 'J']);
});

test('Esc cancels and keeps the old shortcut; shortcuts come back', async () => {
  const before = (await s.call('settings')).shortcut.combo;
  await change().click();
  await s.page.keyboard.press('Escape');
  await expect.poll(() => s.call('events')).toContain('resume');
  expect((await s.call('settings')).shortcut.combo).toEqual(before);
  expect((await s.call('events')).some((e) => e.startsWith('apply:'))).toBe(false);
});

test('a key without a modifier shows hotkey_invalid inline and changes nothing', async () => {
  const before = (await s.call('settings')).shortcut.combo;
  await change().click();
  await s.page.keyboard.press('KeyA');
  await expect(s.page.getByRole('alert')).toHaveText(messageText('hotkey_invalid'));
  expect((await s.call('settings')).shortcut.combo).toEqual(before);
});

test('a shortcut another app holds shows hotkey_in_use inline and is not stored', async () => {
  const before = (await s.call('settings')).shortcut.combo;
  await s.call('setApplyResult', 'in_use');
  await change().click();
  await s.page.keyboard.press('Control+Shift+KeyK');
  await expect(s.page.getByRole('alert')).toHaveText(messageText('hotkey_in_use', { shortcut: 'Ctrl+Shift+K' }));
  expect((await s.call('settings')).shortcut.combo).toEqual(before);
});

test('the Cancel button ends the capture and gives the shortcuts back', async () => {
  await change().click();
  await expect.poll(() => s.call('events')).toContain('suspend');
  await s.page.getByRole('button', { name: t.general.cancelCapture }).click();
  await expect.poll(() => s.call('events')).toContain('resume');
});
