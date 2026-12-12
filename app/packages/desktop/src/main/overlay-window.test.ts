// The overlay window's moves and hides (main/overlay-window.ts), with Electron faked: two displays side by side.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createOverlay } from './overlay-window';

const fake = vi.hoisted(() => {
  const state = {
    pointer: { x: 500, y: 500 },
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    visible: false,
    hides: 0,
    sent: [] as unknown[],
  };
  const win = {
    setIgnoreMouseEvents: () => undefined,
    setAlwaysOnTop: () => undefined,
    setBounds: (bounds: typeof state.bounds) => {
      state.bounds = bounds;
    },
    isDestroyed: () => false,
    isVisible: () => state.visible,
    showInactive: () => {
      state.visible = true;
    },
    hide: () => {
      state.visible = false;
      state.hides += 1;
    },
    destroy: () => undefined,
    webContents: {
      send: (_channel: string, payload: unknown) => state.sent.push(payload),
      on: () => undefined,
      ipc: { on: () => undefined, handle: () => undefined },
    },
  };
  return { state, win };
});

vi.mock('electron', () => ({
  screen: {
    getCursorScreenPoint: () => ({ ...fake.state.pointer }),
    getDisplayNearestPoint: (p: { x: number }) => ({
      workArea: { x: p.x < 1920 ? 0 : 1920, y: 0, width: 1920, height: 1040 },
    }),
    on: () => undefined,
    off: () => undefined,
  },
}));
vi.mock('./windows', () => ({
  createWindow: () => fake.win,
  isOurSender: () => true,
  registerWindowKind: () => undefined,
}));

const ON_A = { x: 500, y: 500 };
const ON_B = { x: 2500, y: 500 };
const display = () => (fake.state.bounds.x < 1920 ? 'A' : 'B');
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const recording = { kind: 'recording', elapsedMs: 0, language: 'en' } as const;
const done = { kind: 'message', code: 'done' } as const;

const overlayAt = () =>
  createOverlay({} as Parameters<typeof createOverlay>[0], {
    position: () => 'bottomCenter',
    clock: { now: () => 0, setTimeout: () => () => undefined },
  });

beforeEach(() => {
  Object.assign(fake.state, { pointer: ON_A, visible: false, hides: 0, sent: [] });
});

describe('overlay window', () => {
  it.each([true, false])(
    'stays on the display of the dictation start through idle and done (begin: %s)',
    async (begin) => {
      const overlay = overlayAt();
      if (begin) overlay.begin();
      overlay.show(recording);
      fake.state.pointer = ON_B;
      overlay.show({ kind: 'writing', percent: null });
      const hides = fake.state.hides;
      overlay.idle();
      overlay.show(done, 1500);
      expect(display()).toBe('A');
      await tick();
      expect(fake.state).toMatchObject({ visible: true, hides });
    },
  );

  it('takes the display at begin, not at the first frame or the fallback notice', async () => {
    const overlay = overlayAt();
    overlay.begin();
    await tick();
    fake.state.pointer = ON_B;
    overlay.show({ kind: 'message', code: 'mic_fallback', params: { name: 'USB' } }, 6000);
    expect(display()).toBe('A');
    overlay.show(recording);
    expect(display()).toBe('A');
  });

  it('keeps the dictation display for a message after idle when nothing was shown yet', () => {
    const overlay = overlayAt();
    overlay.begin();
    fake.state.pointer = ON_B;
    overlay.idle();
    overlay.show({ kind: 'message', code: 'mic_not_responding' }, 6000);
    expect(display()).toBe('A');
  });

  it('sends and shows a fallback notice for a device name longer than the IPC limit, cut', () => {
    const overlay = overlayAt();
    overlay.begin();
    overlay.show({ kind: 'message', code: 'mic_fallback', params: { name: 'x'.repeat(300) } }, 6000);
    expect(fake.state.sent.at(-1)).toEqual({
      kind: 'message',
      code: 'mic_fallback',
      params: { name: `${'x'.repeat(199)}…` },
    });
    expect(fake.state.visible).toBe(true);
  });

  it('does not put the window on screen when the view cannot be sent', () => {
    const overlay = overlayAt();
    overlay.show({ kind: 'writing', percent: 140 });
    expect(fake.state.sent).toEqual([]);
    expect(fake.state.visible).toBe(false);
  });

  it('hides after idle when no message follows', async () => {
    const overlay = overlayAt();
    overlay.show(recording);
    overlay.idle();
    await tick();
    expect(fake.state.visible).toBe(false);
  });

  it('places a message that no dictation led to, and the next recording, at the pointer', async () => {
    const overlay = overlayAt();
    overlay.show(recording);
    overlay.idle();
    overlay.show(done, 1500);
    await tick();
    fake.state.pointer = ON_B;
    // The old message is still up.
    overlay.show({ kind: 'message', code: 'model_missing' }, 6000);
    expect(display()).toBe('B');
    fake.state.pointer = ON_A;
    overlay.begin();
    overlay.show(recording);
    expect(display()).toBe('A');
  });
});
