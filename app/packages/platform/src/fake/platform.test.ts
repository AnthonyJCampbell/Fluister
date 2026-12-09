// The fake Platform follows SPEC §4.7 step 2 order and records what it did, so S6/S16a tests can rely on it.
import type { PasteOptions } from '@fluister/core/contracts/index';
import { describe, expect, it } from 'vitest';
import { createFakePlatform } from './index';

const TARGET = { handle: 'fake-window-1', elevated: false as const };
const opts = (o: Partial<PasteOptions> = {}): PasteOptions => ({
  method: 'clipboard',
  restoreDelayMs: 500,
  expectedTarget: TARGET,
  ...o,
});

describe('fake Platform: deliver (§4.7)', () => {
  it('pastes through the clipboard, restoring it, every write opted out of history', async () => {
    const p = createFakePlatform();
    p.control.clipboard = 'user clipboard';
    expect(await p.paste.deliver('hello', opts())).toEqual({ ok: true, value: undefined });
    expect(p.control.pasted).toEqual([{ text: 'hello', method: 'clipboard' }]);
    expect(p.control.clipboardWrites.map((w) => [w.reason, w.text, w.excludedFromHistory])).toEqual([
      ['paste', 'hello', true],
      ['restore', 'user clipboard', true],
    ]);
    expect(p.control.clipboard).toBe('user clipboard');
    expect(p.control.clipboardReads).toBe(1);
  });

  it('type never reads or writes the clipboard', async () => {
    const p = createFakePlatform();
    expect((await p.paste.deliver('hi', opts({ method: 'type' }))).ok).toBe(true);
    expect(p.control.clipboardReads).toBe(0);
    expect(p.control.clipboardWrites).toEqual([]);
  });

  it.each([
    ['copyOnly', (p: ReturnType<typeof createFakePlatform>) => p, opts({ method: 'copyOnly' }), 'unsupported'],
    [
      'no expected target',
      (p: ReturnType<typeof createFakePlatform>) => p,
      opts({ expectedTarget: null }),
      'no_target',
    ],
    [
      'nothing in front (an expected target is gone)',
      (p: ReturnType<typeof createFakePlatform>) => (p.control.setForeground(null), p),
      opts(),
      'target_changed',
    ],
    [
      'another window in front',
      (p: ReturnType<typeof createFakePlatform>) => (p.control.setForeground({ handle: 'w2', elevated: false }), p),
      opts(),
      'target_changed',
    ],
    [
      'elevated target',
      (p: ReturnType<typeof createFakePlatform>) => (p.control.setForeground({ ...TARGET, elevated: true }), p),
      opts(),
      'target_elevated',
    ],
    [
      'elevation unknown',
      (p: ReturnType<typeof createFakePlatform>) => (p.control.setForeground({ ...TARGET, elevated: 'unknown' }), p),
      opts(),
      'target_elevated',
    ],
    [
      'session locked',
      (p: ReturnType<typeof createFakePlatform>) => (p.control.setLocked(true), p),
      opts(),
      'session_locked',
    ],
    [
      'modifiers held',
      (p: ReturnType<typeof createFakePlatform>) => ((p.control.modifiersHeld = true), p),
      opts(),
      'modifiers_held',
    ],
  ] as const)('refuses without touching the clipboard: %s', async (_name, arrange, options, error) => {
    const p = arrange(createFakePlatform());
    expect(await p.paste.deliver('x', options)).toEqual({ ok: false, error });
    expect(p.control.clipboardReads).toBe(0);
    expect(p.control.clipboardWrites).toEqual([]);
    expect(p.control.pasted).toEqual([]);
  });

  it('pastes into an elevated target when Fluister itself is elevated', async () => {
    const p = createFakePlatform();
    p.control.selfElevated = true;
    p.control.setForeground({ ...TARGET, elevated: true });
    expect((await p.paste.deliver('x', opts())).ok).toBe(true);
  });

  it('reports inject_failed and still restores the clipboard', async () => {
    const p = createFakePlatform();
    p.control.clipboard = 'keep';
    p.control.injectFails = true;
    expect(await p.paste.deliver('x', opts())).toEqual({ ok: false, error: 'inject_failed' });
    expect(p.control.clipboard).toBe('keep');
    expect(await p.paste.deliver('x', opts({ method: 'type' }))).toEqual({ ok: false, error: 'inject_failed' });
  });

  it('refuses methods the platform does not offer', async () => {
    const p = createFakePlatform({ methods: ['clipboard', 'copyOnly'] });
    expect(await p.paste.deliver('x', opts({ method: 'type' }))).toEqual({ ok: false, error: 'unsupported' });
  });
});

describe('fake Platform: copy, hotkeys, permissions, startup', () => {
  it('copy writes once with the opt-out formats, or reports a busy clipboard', async () => {
    const p = createFakePlatform();
    expect((await p.paste.copy('t')).ok).toBe(true);
    expect(p.control.clipboardWrites).toEqual([{ text: 't', excludedFromHistory: true, reason: 'copy' }]);
    p.control.clipboardBusy = true;
    expect(await p.paste.copy('t')).toEqual({ ok: false, error: 'clipboard_busy' });
  });

  it('press and release call the registered handlers; key-up is absent without keyUp', () => {
    const calls: string[] = [];
    const on = { down: () => calls.push('down'), up: () => calls.push('up') };
    const p = createFakePlatform();
    p.hotkeys.register('dictate', { mods: ['ctrl', 'shift'], key: 'Space' }, on);
    expect(p.control.press('dictate')).toBe(true);
    expect(p.control.release('dictate')).toBe(true);
    expect(p.control.press('pasteLast')).toBe(false);
    expect(calls).toEqual(['down', 'up']);
    const noKeyUp = createFakePlatform({ keyUp: false });
    noKeyUp.hotkeys.register('dictate', { mods: ['ctrl'], key: 'KeyD' }, on);
    noKeyUp.control.release('dictate');
    expect(calls).toEqual(['down', 'up']);
    expect(noKeyUp.hotkeys.capabilities().keyUp).toBe(false);
  });

  it('cancel accepts only plain Esc; a combo held by another app is in_use', () => {
    const p = createFakePlatform();
    const on = { down: () => undefined, up: () => undefined };
    expect(p.hotkeys.register('cancel', { mods: ['ctrl'], key: 'Escape' }, on)).toEqual({
      ok: false,
      error: 'invalid',
    });
    p.control.takenCombos.push({ mods: ['shift', 'ctrl'], key: 'Space' });
    expect(p.hotkeys.register('dictate', { mods: ['ctrl', 'shift'], key: 'Space' }, on)).toEqual({
      ok: false,
      error: 'in_use',
    });
    expect(p.control.registered().size).toBe(0);
  });

  it('re-registering an id replaces its combo', () => {
    const p = createFakePlatform();
    const on = { down: () => undefined, up: () => undefined };
    p.hotkeys.register('dictate', { mods: ['ctrl'], key: 'KeyA' }, on);
    p.hotkeys.register('dictate', { mods: ['ctrl'], key: 'KeyB' }, on);
    expect(p.control.registered().get('dictate')).toEqual({ mods: ['ctrl'], key: 'KeyB' });
  });

  it('permissions: granted microphone on Windows, settings opened on request', async () => {
    const p = createFakePlatform();
    expect(await p.permissions.status('microphone')).toBe('granted');
    expect(await p.permissions.status('accessibility')).toBe('not_needed');
    p.control.permissions.set('microphone', 'denied');
    expect(await p.permissions.request('microphone')).toBe('denied');
    p.permissions.openSettings('microphone');
    expect(p.control.openedSettings).toEqual(['microphone']);
    expect(await createFakePlatform({ os: 'mac' }).permissions.status('accessibility')).toBe('unknown');
  });

  it('startup can fail', async () => {
    const p = createFakePlatform();
    p.control.startupFails = true;
    expect(await p.startup.set(true)).toEqual({ ok: false, error: 'failed' });
    expect(await p.startup.get()).toBe(false);
  });
});
