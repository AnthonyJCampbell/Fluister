// S17 Done when: fed by a fake state stream the pill is visible, not focused, not focusable, on top, inside the work
// area, a test window keeps focus, and every state shows its text.
import { expect, test } from '@playwright/test';
import type { OverlayRequest } from '../../packages/desktop/src/overlay/model';
import { launchOverlay, type LaunchedOverlay } from './launch';

const STATES: [string, OverlayRequest, RegExp[]][] = [
  ['recording', { kind: 'recording', elapsedMs: 12_000, language: 'nl' }, [/Recording 0:1\d/, /NL/]],
  // S32 (D34): no length cap, so the clock goes past an hour.
  ['recording an hour', { kind: 'recording', elapsedMs: 3_600_000, language: 'en' }, [/Recording 1:00:0\d/, /EN/]],
  ['writing', { kind: 'writing', percent: null }, [/^Writing…$/]],
  ['writing with percent', { kind: 'writing', percent: 42.4 }, [/^Writing… 42%$/]],
  ['done', { kind: 'message', code: 'done' }, [/^Done$/]],
  ['copied', { kind: 'message', code: 'copied' }, [/^Copied – press Ctrl\+V to paste$/]],
  ['hint', { kind: 'message', code: 'tap_hint' }, [/^Hold the shortcut while you speak\.$/]],
  ['error', { kind: 'message', code: 'transcribe_timeout' }, [/pick a faster model\.$/]],
  [
    'error with parameter',
    { kind: 'message', code: 'hotkey_in_use', params: { shortcut: 'Ctrl+Shift+Space' } },
    [/^Ctrl\+Shift\+Space is used by another app\./],
  ],
];

let overlay: LaunchedOverlay;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  overlay = await launchOverlay();
  await overlay.call('openTarget');
});

test.afterAll(async () => {
  await overlay?.close();
});

const state = () => overlay.call('state');

function inside(s: Awaited<ReturnType<typeof state>>): void {
  expect(s.bounds.x).toBeGreaterThanOrEqual(s.workArea.x);
  expect(s.bounds.y).toBeGreaterThanOrEqual(s.workArea.y);
  expect(s.bounds.x + s.bounds.width).toBeLessThanOrEqual(s.workArea.x + s.workArea.width);
  expect(s.bounds.y + s.bounds.height).toBeLessThanOrEqual(s.workArea.y + s.workArea.height);
}

test('hidden until there is something to show', async () => {
  expect((await state()).visible).toBe(false);
});

test('visible on top without taking the focus', async () => {
  await expect.poll(async () => (await state()).targetFocused).toBe(true);
  await overlay.call('show', { kind: 'recording', elapsedMs: 0, language: 'en' });
  await expect.poll(async () => (await state()).visible).toBe(true);
  const s = await state();
  expect(s).toMatchObject({ focused: false, focusable: false, alwaysOnTop: true, targetFocused: true });
  inside(s);
  // 260 × 52, bottom centre, 16 above the bottom of the work area (rounding at fractional scales: ±1).
  expect(Math.abs(s.bounds.width - 260)).toBeLessThanOrEqual(1);
  expect(Math.abs(s.bounds.height - 52)).toBeLessThanOrEqual(1);
  expect(Math.abs(s.workArea.y + s.workArea.height - s.bounds.y - s.bounds.height - 16)).toBeLessThanOrEqual(1);
  expect(Math.abs(s.bounds.x + s.bounds.width / 2 - s.workArea.x - s.workArea.width / 2)).toBeLessThanOrEqual(1);
});

test('every state shows its text, inside the work area, and the test window keeps the focus', async () => {
  const status = overlay.page.getByRole('status');
  for (const [name, view, texts] of STATES) {
    await overlay.call('show', view);
    for (const text of texts) await expect(status.getByText(text), name).toBeVisible();
    const s = await state();
    expect(s, name).toMatchObject({ visible: true, focused: false, targetFocused: true });
    inside(s);
  }
});

test('nothing in a pill is cut off', async () => {
  for (const [name, view] of STATES) {
    await overlay.call('show', view);
    await expect
      .poll(
        () =>
          overlay.page
            .locator('[data-kind]')
            .evaluate((pill) =>
              [pill, ...pill.querySelectorAll('span')].every(
                (el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1,
              ),
            ),
        { message: name },
      )
      .toBe(true);
  }
});

test('the time counts on and the waveform follows the level', async () => {
  await overlay.call('show', { kind: 'writing', percent: null });
  await overlay.call('show', { kind: 'recording', elapsedMs: 0, language: 'auto' });
  await expect(overlay.page.getByText(/Recording 0:01/)).toBeVisible();
  await expect(overlay.page.getByText('AUTO')).toBeVisible();
  const last = overlay.page.getByTestId('waveform').locator('rect').last();
  await expect(last).toHaveAttribute('height', '2');
  await overlay.call('level', 0);
  await expect(last).toHaveAttribute('height', '20');
});

test('a notice shows under the recording and goes away again', async () => {
  // The machine's order: the fallback is known when the microphone opens, `recording` only at the first frame.
  await overlay.call('begin');
  await overlay.call('show', { kind: 'message', code: 'mic_fallback', params: { name: 'USB mic' } }, 1500);
  await overlay.call('show', { kind: 'recording', elapsedMs: 0, language: 'en' });
  await expect(overlay.page.getByText(/'USB mic' was disconnected/)).toBeVisible();
  await expect(overlay.page.getByText(/Recording/)).toBeVisible();
  await expect(overlay.page.getByText(/disconnected/)).toBeHidden();
  await expect(overlay.page.getByText(/Recording/)).toBeVisible();
  expect((await state()).visible).toBe(true);
});

test('a page that reloads is sent the current status again', async () => {
  await overlay.call('show', { kind: 'message', code: 'copied' });
  await overlay.page.reload();
  await expect(overlay.page.getByText('Copied – press Ctrl+V to paste')).toBeVisible();
});

test('a message hides the window after its time, and idle hides a recording', async () => {
  await overlay.call('show', { kind: 'message', code: 'done' }, 300);
  await expect.poll(async () => (await state()).visible).toBe(false);
  await overlay.call('show', { kind: 'recording', elapsedMs: 0, language: 'en' });
  await overlay.call('idle');
  await expect.poll(async () => (await state()).visible).toBe(false);
});

test('near pointer stays inside the work area; off never shows', async () => {
  await overlay.call('setPosition', 'nearPointer');
  await overlay.call('show', { kind: 'recording', elapsedMs: 0, language: 'en' });
  await expect.poll(async () => (await state()).visible).toBe(true);
  inside(await state());
  await overlay.call('setPosition', 'off');
  await overlay.call('show', { kind: 'writing', percent: null });
  await expect.poll(async () => (await state()).visible).toBe(false);
});
