// SPEC §8.7: the overlay's states (§5.2) that its harness can show, fed by a fake state stream: recording in light,
// dark and high contrast, then writing, writing with percent, done, copied, a hint and a three-line error in light.
// The picture is the pill itself (the window around it is transparent). The running recording clock is masked.
// Baselines: baselines/overlay/<state>-<theme>.png.
import { expect, test } from '@playwright/test';
import { messages } from '../../packages/core/src/strings/messages';
import { overlay as t } from '../../packages/core/src/strings/overlay';
import type { OverlayRequest } from '../../packages/desktop/src/overlay/model';
import { launchHarness, type Launched } from './launch';
import { setTheme, snap, type Theme } from './snap';

const RECORDING: OverlayRequest = { kind: 'recording', elapsedMs: 12_000, language: 'en' };
const SHOTS: [string, OverlayRequest, Theme][] = [
  ['recording', RECORDING, 'light'],
  ['recording', RECORDING, 'dark'],
  ['recording', RECORDING, 'contrast'],
  ['writing', { kind: 'writing', percent: null }, 'light'],
  ['writing-percent', { kind: 'writing', percent: 42 }, 'light'],
  ['done', { kind: 'message', code: 'done' }, 'light'],
  ['copied', { kind: 'message', code: 'copied' }, 'light'],
  ['hint', { kind: 'message', code: 'tap_hint' }, 'light'],
  ['error', { kind: 'message', code: 'whisper_path_unsupported' }, 'light'],
];

let o: Launched;

test.beforeAll(async () => {
  o = await launchHarness('overlay');
  await expect(o.page.getByRole('status')).toBeAttached();
});

test.afterAll(async () => {
  await o?.close();
});

for (const [state, view, theme] of SHOTS) {
  test(`overlay ${state}, ${theme}`, async () => {
    if (view.kind === 'recording') await o.call('begin');
    // No end time: the state stays until the next one.
    await o.call('show', view, null);
    const pill = o.page.locator('[data-kind]');
    await expect(pill).toHaveAttribute('data-kind', view.kind);
    // The same element changes its text from one state to the next: wait for this state's text.
    if (view.kind === 'message') await expect(pill).toHaveText(messages[view.code]);
    else if (view.kind === 'writing')
      await expect(pill).toHaveText(
        view.percent === null ? t.writing : t.writingPercent.replace('{percent}', String(view.percent)),
      );
    await setTheme(o.page, theme);
    const mask = view.kind === 'recording' ? [pill.getByText(/^\d+:\d\d$/)] : [];
    await snap(pill, 'overlay', `${state}-${theme}`, { mask });
  });
}
