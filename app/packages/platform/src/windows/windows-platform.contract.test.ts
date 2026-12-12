// SLICES S16 "Done when": the shared Platform contract suite (SPEC §3.3) against the assembled Windows Platform
// (platform/src/windows/index.ts), plus the wiring S16 adds: S13's paste gets S12's focus, lock and modifier checks.
// Under Vitest there is no Electron: globalShortcut, the login item, media access and the clipboard are stand-ins
// that behave like Electron's, and keys are never really sent. On Windows, focus and RegisterHotKey are the real
// Win32 calls; elsewhere (cloud CI) they are fakes, as SPEC §8.2 allows.
import type { ForegroundTarget } from '@fluister/core/contracts/index';
import { FakeLogger } from '@fluister/core/contracts/fakes/index';
import { platformSuite } from '@fluister/core/contracts/suites/index';
import { describe, expect, it } from 'vitest';
import type { FocusWin32 } from './focus/index';
import { acceleratorToCombo, usLayout } from './hotkeys/combo-map';
import type { GlobalShortcutLike, HotkeyWindow, NativeHotkeyApi } from './hotkeys/index';
import { createWindowsPlatform, type WindowsPlatformDeps } from './index';
import type { ClipboardEntry, ClipboardPort, KeyChord } from './paste/index';

const onWindows = process.platform === 'win32';

function electronLikeGlobalShortcut(): GlobalShortcutLike {
  const held = new Set<string>();
  return {
    register(accelerator) {
      if (acceleratorToCombo(accelerator) === null)
        throw new Error(`Error processing argument at index 0, conversion failure from ${accelerator}`);
      if (held.has(accelerator)) return false;
      held.add(accelerator);
      return true;
    },
    unregister(accelerator) {
      held.delete(accelerator);
    },
  };
}

/** A window handle of 0 makes RegisterHotKey post to the thread queue: registration is real, delivery is not. */
const threadWindow: HotkeyWindow = {
  isDestroyed: () => false,
  getNativeWindowHandle: () => Buffer.alloc(8),
  hookWindowMessage: () => undefined,
  unhookWindowMessage: () => undefined,
};

function fakeNative(): NativeHotkeyApi {
  const held = new Set<number>();
  return {
    register: (_hwnd, id) => (held.has(id) ? false : (held.add(id), true)),
    unregister: (_hwnd, id) => held.delete(id),
  };
}

function fakeFocusWin32(over: Partial<FocusWin32> = {}): FocusWin32 {
  return {
    foregroundWindow: () => 4242n,
    windowProcessId: () => 7,
    currentProcessId: () => 1,
    processElevation: () => false,
    selfElevation: () => false,
    inputDesktopName: () => 'Default',
    ...over,
  };
}

/** An in-memory clipboard: unit tests never touch the user's real clipboard. */
function memoryClipboard(): ClipboardPort & { entries: ClipboardEntry[]; writes: number } {
  let seq = 1;
  const port = {
    entries: [] as ClipboardEntry[],
    writes: 0,
    async read(types: readonly string[]) {
      return port.entries.filter((e) => types.includes(e.type));
    },
    async write(entries: readonly ClipboardEntry[]) {
      port.entries = [...entries];
      port.writes++;
      seq++;
    },
    sequenceNumber: () => seq,
  };
  return port;
}

interface Built {
  deps: WindowsPlatformDeps;
  clipboard: ReturnType<typeof memoryClipboard>;
  sent: KeyChord[];
}

function build(over: Partial<WindowsPlatformDeps> = {}): Built {
  let openAtLogin = false;
  const clipboard = memoryClipboard();
  const sent: KeyChord[] = [];
  const deps: WindowsPlatformDeps = {
    hotkeys: {
      globalShortcut: electronLikeGlobalShortcut(),
      window: threadWindow,
      ...(onWindows
        ? {}
        : { native: fakeNative(), layout: usLayout, repeatTiming: () => ({ delayMs: 500, periodMs: 33 }) }),
    },
    mediaAccess: { getMediaAccessStatus: () => 'granted' },
    loginItems: {
      getLoginItemSettings: () => ({ openAtLogin }),
      setLoginItemSettings: (s) => {
        openAtLogin = s.openAtLogin;
      },
    },
    clipboard,
    keys: {
      send: (chord) => {
        sent.push(chord);
        return true;
      },
    },
    logger: new FakeLogger(),
    // Never read the real keyboard here: a key held on the test machine would make deliver wait.
    anyModifierDown: () => false,
    ...(onWindows ? {} : { focusWin32: fakeFocusWin32() }),
    ...over,
  };
  return { deps, clipboard, sent };
}

describe(`Windows Platform, assembled (${onWindows ? 'real Win32' : 'fake Win32'})`, () => {
  platformSuite({ describe, it }, () => createWindowsPlatform(build().deps));

  it('is the Windows platform: toggle only (D24), conflicts detected', () => {
    const p = createWindowsPlatform(build().deps);
    expect(p.os).toBe('windows');
    expect(p.hotkeys.capabilities()).toEqual({ keyUp: false, detectsConflicts: true });
  });

  const target: ForegroundTarget = { handle: '4242', elevated: false };

  it('paste uses focus: pastes into the window in front, with the opt-out formats', async () => {
    const b = build({ focusWin32: fakeFocusWin32() });
    const p = createWindowsPlatform(b.deps);
    const r = await p.paste.deliver('hello', { method: 'clipboard', restoreDelayMs: 100, expectedTarget: target });
    expect(r).toEqual({ ok: true, value: undefined });
    expect(b.sent).toEqual(['ctrlV']);
    await p.paste.idle();
  });

  it('paste uses focus: another window in front → target_changed, clipboard untouched', async () => {
    const b = build({ focusWin32: fakeFocusWin32({ foregroundWindow: () => 999n }) });
    const p = createWindowsPlatform(b.deps);
    const r = await p.paste.deliver('hello', { method: 'clipboard', restoreDelayMs: 100, expectedTarget: target });
    expect(r).toEqual({ ok: false, error: 'target_changed' });
    expect(b.clipboard.writes).toBe(0);
  });

  it('paste uses the lock state: a locked session → session_locked', async () => {
    const b = build({ focusWin32: fakeFocusWin32({ inputDesktopName: () => null }) });
    const r = await createWindowsPlatform(b.deps).paste.deliver('x', {
      method: 'clipboard',
      restoreDelayMs: 100,
      expectedTarget: target,
    });
    expect(r).toEqual({ ok: false, error: 'session_locked' });
  });

  it('paste uses the lock events from powerMonitor', async () => {
    const listeners = new Map<string, () => void>();
    const b = build({
      focusWin32: fakeFocusWin32(),
      lockEvents: { on: (event, l) => listeners.set(event, l) },
    });
    const p = createWindowsPlatform(b.deps);
    listeners.get('lock-screen')!();
    const r = await p.paste.deliver('x', { method: 'clipboard', restoreDelayMs: 100, expectedTarget: target });
    expect(r).toEqual({ ok: false, error: 'session_locked' });
  });

  it('paste uses elevation: an elevated target while Fluister is not → target_elevated', async () => {
    const b = build({ focusWin32: fakeFocusWin32({ processElevation: () => true }) });
    const r = await createWindowsPlatform(b.deps).paste.deliver('x', {
      method: 'clipboard',
      restoreDelayMs: 100,
      expectedTarget: { handle: '4242', elevated: true },
    });
    expect(r).toEqual({ ok: false, error: 'target_elevated' });
  });

  it("Fluister's own elevation 'unknown' counts as not elevated", async () => {
    const b = build({
      focusWin32: fakeFocusWin32({ processElevation: () => 'unknown', selfElevation: () => 'unknown' }),
    });
    const r = await createWindowsPlatform(b.deps).paste.deliver('x', {
      method: 'clipboard',
      restoreDelayMs: 100,
      expectedTarget: { handle: '4242', elevated: 'unknown' },
    });
    expect(r).toEqual({ ok: false, error: 'target_elevated' });
  });

  it('paste uses the modifier check: a modifier still held → modifiers_held, no keys sent', async () => {
    const b = build({ focusWin32: fakeFocusWin32(), anyModifierDown: () => true });
    const r = await createWindowsPlatform(b.deps).paste.deliver('x', {
      method: 'clipboard',
      restoreDelayMs: 100,
      expectedTarget: target,
    });
    expect(r).toEqual({ ok: false, error: 'modifiers_held' });
    expect(b.sent).toEqual([]);
  });

  it('permissions open the microphone privacy page through the link helper', () => {
    const opened: string[] = [];
    const p = createWindowsPlatform(build({ openExternal: (u) => opened.push(u) }).deps);
    p.permissions.openSettings('microphone');
    expect(opened).toEqual(['ms-settings:privacy-microphone']);
  });
});
