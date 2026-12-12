// S20 Done when: every state of SPEC §5.4 for the Models page through a steerable fake model store, the measured
// speed, and axe in light, dark and forced colours. The real window, preload and IPC sit in between.
import { expect, test } from '@playwright/test';
import { messages } from '../../packages/core/src/strings/messages';
import { models as t } from '../../packages/core/src/strings/models';
import { axeViolations } from '../gallery/axe';
import { launchModels, type LaunchedModels } from './launch';

let s: LaunchedModels;
test.beforeEach(async () => {
  s = await launchModels();
});
test.afterEach(async () => {
  await s.close();
});

const row = (name: string) => s.page.getByRole('group', { name, exact: true });
const button = (name: string, action: string) => s.page.getByRole('button', { name: `${action} ${name}`, exact: true });

test('the list shows size, labels and measured speed; large models hide behind Show all models', async () => {
  await expect(s.page.getByRole('heading', { level: 1 })).toHaveText('Models');
  const parakeet = row('Parakeet');
  await expect(parakeet).toContainText('640 MB');
  await expect(parakeet).toContainText(t.labels.recommended);
  await expect(parakeet).toContainText(t.labels.builtIn);
  await expect(parakeet).toContainText(t.labels.active);
  await expect(parakeet).toContainText('0.12');
  await expect(row('Tiny')).toContainText(t.labels.notDownloaded);
  await expect(row('Tiny')).toContainText(t.speedUnknown);
  await expect(row('Small')).toContainText(t.labels.slow);
  await expect(row('Large')).toHaveCount(0);
  await s.page.getByRole('switch', { name: t.showAll }).click();
  await expect(row('Large')).toContainText('1.6 GB');
});

test('download: percent and megabytes, then verifying, then ready; Cancel returns to Download', async () => {
  await button('Small', t.actions.download).click();
  await expect(button('Small', t.actions.cancel)).toBeVisible();
  await s.call('progress', 'small', 0.5);
  await expect(row('Small')).toContainText('50%');
  await expect(row('Small')).toContainText('91 MB of 181 MB');
  await s.call('progress', 'small', 0.999);
  await expect(row('Small')).toContainText(t.verifying);
  await s.call('finish', 'small');
  await expect(row('Small')).toContainText(t.labels.ready);
  await expect(s.page.getByRole('status').filter({ hasText: 'Small is ready.' })).toBeVisible();

  await button('Tiny', t.actions.download).click();
  await button('Tiny', t.actions.cancel).click();
  await expect(button('Tiny', t.actions.download)).toBeVisible();
});

test('failed downloads say why, offer Retry, and a retry can succeed', async () => {
  await button('Tiny', t.actions.download).click();
  await s.call('fail', 'tiny', 'disk_full');
  await expect(s.page.getByRole('alert')).toHaveText(messages.disk_full);
  await expect(button('Tiny', t.actions.retry)).toBeVisible();
  await button('Tiny', t.actions.retry).click();
  await expect(s.page.getByRole('alert')).toHaveCount(0);
  await s.call('fail', 'tiny', 'hash_mismatch');
  await expect(s.page.getByRole('alert')).toHaveText(messages.hash_mismatch);
  await button('Tiny', t.actions.retry).click();
  await s.call('fail', 'tiny', 'download_failed');
  await expect(s.page.getByRole('alert')).toHaveText(messages.download_failed);
  await button('Tiny', t.actions.retry).click();
  await s.call('finish', 'tiny');
  await expect(row('Tiny')).toContainText(t.labels.ready);
  await expect(s.page.getByRole('alert')).toHaveCount(0);
});

test('Use makes a ready model the active one; an engine that will not start says so', async () => {
  await button('Tiny', t.actions.download).click();
  await s.call('finish', 'tiny');
  await s.call('setActivateFails', true);
  await button('Tiny', t.actions.use).click();
  await expect(s.page.getByRole('alert')).toHaveText(t.failed.use);
  await s.call('setActivateFails', false);
  await button('Tiny', t.actions.use).click();
  await expect.poll(async () => (await s.call('settings')).speech.model).toBe('tiny');
  await expect(row('Tiny')).toContainText(t.labels.active);
  await expect(row('Parakeet')).not.toContainText(t.labels.active);
  await expect(button('Tiny', t.actions.use)).toHaveCount(0);
});

test('Delete asks first; built-in and active models cannot be deleted', async () => {
  await button('Tiny', t.actions.download).click();
  await s.call('finish', 'tiny');
  await expect(button('Parakeet', t.actions.delete)).toHaveCount(0);
  await button('Tiny', t.actions.delete).click();
  await s.page.getByRole('button', { name: t.confirmDelete.cancel }).click();
  await expect(row('Tiny')).toContainText(t.labels.ready);

  await s.call('setRemoveError', 'io');
  await button('Tiny', t.actions.delete).click();
  await s.page.getByRole('button', { name: t.confirmDelete.confirm, exact: true }).click();
  await expect(s.page.getByRole('alert')).toHaveText(t.failed.delete);
  await s.call('setRemoveError', null);
  await button('Tiny', t.actions.delete).click();
  await s.page.getByRole('button', { name: t.confirmDelete.confirm, exact: true }).click();
  await expect(row('Tiny')).toContainText(t.labels.notDownloaded);

  await button('Small', t.actions.download).click();
  await s.call('finish', 'small');
  await button('Small', t.actions.use).click();
  await expect(button('Small', t.actions.delete)).toHaveCount(0);
});

const modes = [
  { name: 'light', media: { colorScheme: 'light', forcedColors: 'none' } },
  { name: 'dark', media: { colorScheme: 'dark', forcedColors: 'none' } },
  { name: 'forced colours', media: { colorScheme: 'light', forcedColors: 'active' } },
] as const;

for (const mode of modes) {
  test(`${mode.name}: zero axe violations with a download running and a failure shown`, async () => {
    await button('Small', t.actions.download).click();
    await s.call('progress', 'small', 0.4);
    await button('Tiny', t.actions.download).click();
    await s.call('fail', 'tiny', 'disk_full');
    await expect(s.page.getByRole('alert')).toBeVisible();
    await s.page.emulateMedia(mode.media);
    await expect(s.page.locator('html')).toHaveAttribute(
      'data-theme',
      mode.name === 'forced colours' ? 'contrast' : mode.name,
    );
    const found = await axeViolations(s.page, ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']);
    expect(found.map((v) => `${v.id}: ${v.targets.join(' | ')}`)).toEqual([]);
  });
}
