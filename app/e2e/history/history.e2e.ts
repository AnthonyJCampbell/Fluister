// S22 Done when: search, copy, delete one and clear all work in the real page over the real IPC and store; the four
// states (empty, no results, turned off, unavailable) show the spec texts. Each test reads the store through the harness.
import { expect, test } from '@playwright/test';
import { history as t } from '../../packages/core/src/strings/history';
import { messageText } from '../../packages/core/src/strings/messages';
import { entry, launchHistory, type LaunchedHistory } from './launch';

let h: LaunchedHistory;
test.afterEach(async () => {
  await h.close();
});

const seed = [entry(1, 'Hello world'), entry(2, 'goede morgen', { language: 'nl' }), entry(3, 'hello again')];
const rows = () => h.page.getByRole('list', { name: t.listLabel }).getByRole('listitem');

test('lists newest first and searches case-insensitively', async () => {
  h = await launchHistory(seed);
  await expect(rows()).toHaveCount(3);
  await h.page.getByRole('searchbox', { name: t.searchLabel }).fill('HELLO');
  await expect(rows()).toHaveCount(2);
  await h.page.getByRole('searchbox', { name: t.searchLabel }).fill('zzz');
  await expect(h.page.getByText(t.noResults)).toBeVisible();
});

test('Copy puts the text on the clipboard and says so; a busy clipboard shows an error', async () => {
  h = await launchHistory(seed);
  await h.page.getByRole('button', { name: `${t.copy}: goede morgen` }).click();
  await expect(h.page.getByText(t.copied, { exact: true })).toBeVisible();
  expect(await h.call('copied')).toEqual(['goede morgen']);
  await h.call('setClipboardBusy', true);
  await h.page.getByRole('button', { name: `${t.copy}: Hello world` }).click();
  await expect(h.page.getByRole('alert')).toHaveText(t.copyFailed);
});

test('Delete removes one entry from the page and from the store', async () => {
  h = await launchHistory(seed);
  await h.page.getByRole('button', { name: `${t.delete}: goede morgen` }).click();
  await expect(rows()).toHaveCount(2);
  expect([...(await h.call('stored'))].sort()).toEqual(['id-1', 'id-3']);
});

test('Clear all asks first; Cancel keeps everything, confirming empties page and store', async () => {
  h = await launchHistory(seed);
  await h.page.getByRole('button', { name: t.clearAll }).click();
  await expect(h.page.getByRole('alertdialog')).toBeVisible();
  await h.page.getByRole('button', { name: t.cancel }).click();
  await expect(rows()).toHaveCount(3);
  await h.page.getByRole('button', { name: t.clearAll }).click();
  await h.page.getByRole('alertdialog').getByRole('button', { name: t.confirmClear }).click();
  await expect(h.page.getByText(/No dictations yet\. Press .+ and speak\./)).toBeVisible();
  expect(await h.call('stored')).toEqual([]);
});

test('a new dictation appears without reopening the page', async () => {
  h = await launchHistory([]);
  await expect(h.page.getByText(/No dictations yet/)).toBeVisible();
  await h.call('add', entry(9, 'fresh one'));
  await expect(rows()).toHaveCount(1);
  await expect(h.page.getByText('fresh one')).toBeVisible();
});

test('turned off and unavailable show their texts and no list', async () => {
  h = await launchHistory([], { limit: 0 });
  await expect(h.page.getByText(t.off)).toBeVisible();
  await expect(h.page.getByText(/No dictations yet/)).toHaveCount(0);
  await expect(h.page.getByRole('button', { name: t.clearAll })).toBeDisabled();
  await h.close();
  h = await launchHistory([entry(1, 'kept in memory')]);
  await h.call('setAvailable', false);
  await h.call('add', entry(2, 'added after'));
  await expect(h.page.getByText(messageText('history_unavailable'))).toBeVisible();
  await expect(h.page.getByText('kept in memory')).toBeVisible();
  await expect(h.page.getByRole('button', { name: t.clearAll })).toBeEnabled();
});
