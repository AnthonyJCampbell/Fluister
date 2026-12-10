// Contract suite: Platform (SPEC §3.3, §4.2, §4.7). Only behaviour every implementation shares; OS details are
// tested by each implementation's own tests. `create` returns a fresh Platform; `cleanup` runs after each test.
import type { Platform } from '../platform';
import type { KeyCombo, PasteMethod, PermissionKind } from '../types';
import { check, checkEqual, checkError, checkOk, type SuiteApi } from './harness';

/** Unusual combos, so a real implementation does not collide with the user's own shortcuts. */
const COMBO_A: KeyCombo = { mods: ['ctrl', 'alt', 'shift'], key: 'F19' };
const COMBO_B: KeyCombo = { mods: ['ctrl', 'alt', 'shift'], key: 'F20' };
const ESC: KeyCombo = { mods: [], key: 'Escape' };
const METHODS: readonly PasteMethod[] = ['clipboard', 'shiftInsert', 'type', 'copyOnly'];
const KINDS: readonly PermissionKind[] = ['microphone', 'accessibility', 'inputMonitoring'];
const STATUSES = ['granted', 'denied', 'unknown', 'not_needed'];
const noop = { down: () => undefined, up: () => undefined };

export function platformSuite(
  t: SuiteApi,
  create: () => Promise<Platform> | Platform,
  cleanup: (p: Platform) => Promise<void> | void = (p) => p.hotkeys.unregisterAll(),
): void {
  const withPlatform = (fn: (p: Platform) => Promise<void> | void) => async () => {
    const p = await create();
    try {
      await fn(p);
    } finally {
      await cleanup(p);
    }
  };

  t.describe('Platform contract', () => {
    t.it(
      'names its OS and reports hotkey capabilities',
      withPlatform((p) => {
        check(p.os === 'windows' || p.os === 'mac', `os is ${String(p.os)}`);
        const caps = p.hotkeys.capabilities();
        checkEqual(typeof caps.keyUp, 'boolean', 'capabilities().keyUp');
        checkEqual(typeof caps.detectsConflicts, 'boolean', 'capabilities().detectsConflicts');
      }),
    );

    t.it(
      'registers a valid combo, and again after unregister',
      withPlatform((p) => {
        checkOk(p.hotkeys.register('dictate', COMBO_A, noop), 'register(dictate, Ctrl+Alt+Shift+F19)');
        p.hotkeys.unregister('dictate');
        checkOk(p.hotkeys.register('dictate', COMBO_A, noop), 'register after unregister');
        p.hotkeys.unregisterAll();
        checkOk(p.hotkeys.register('dictate', COMBO_A, noop), 'register after unregisterAll');
      }),
    );

    t.it(
      'rejects combos §4.2 does not allow',
      withPlatform((p) => {
        const bad: KeyCombo[] = [
          { mods: ['ctrl', 'shift'], key: 'ShiftLeft' }, // modifier only
          { mods: [], key: 'KeyD' }, // no modifier, not F13–F24 or Pause
          { mods: ['ctrl'], key: '' },
        ];
        for (const combo of bad)
          checkError(p.hotkeys.register('dictate', combo, noop), 'invalid', `register ${JSON.stringify(combo)}`);
      }),
    );

    t.it(
      'accepts a single F13–F24 or Pause key',
      withPlatform((p) => {
        checkOk(p.hotkeys.register('dictate', { mods: [], key: 'F24' }, noop), 'register(F24)');
        p.hotkeys.unregister('dictate');
        checkOk(p.hotkeys.register('dictate', { mods: [], key: 'Pause' }, noop), 'register(Pause)');
      }),
    );

    t.it(
      'registers plain Esc for cancel',
      withPlatform((p) => {
        checkOk(p.hotkeys.register('cancel', ESC, noop), 'register(cancel, Esc)');
      }),
    );

    t.it(
      'reports in_use when two ids want the same combo',
      withPlatform((p) => {
        checkOk(p.hotkeys.register('dictate', COMBO_A, noop), 'first registration');
        checkError(p.hotkeys.register('pasteLast', COMBO_A, noop), 'in_use', 'same combo for another id');
        checkOk(p.hotkeys.register('pasteLast', COMBO_B, noop), 'another combo');
      }),
    );

    t.it(
      'lists known paste methods',
      withPlatform((p) => {
        const methods = p.paste.methods();
        check(methods.length > 0, 'methods() is empty');
        for (const m of methods) check(METHODS.includes(m), `unknown paste method ${m}`);
      }),
    );

    t.it(
      'deliver refuses copyOnly and a missing target without throwing',
      withPlatform(async (p) => {
        const target = await p.focus.foregroundTarget();
        const copyOnly = await p.paste.deliver('x', {
          method: 'copyOnly',
          restoreDelayMs: 100,
          expectedTarget: target,
        });
        check(!copyOnly.ok, 'deliver(copyOnly) must return an error, never paste');
        checkError(
          await p.paste.deliver('x', { method: 'clipboard', restoreDelayMs: 100, expectedTarget: null }),
          'no_target',
          'deliver without an expected target',
        );
      }),
    );

    t.it(
      'deliver refuses a target that is not in front',
      withPlatform(async (p) => {
        const stranger = { handle: 'not-a-real-window-handle', elevated: false as const };
        checkError(
          await p.paste.deliver('x', { method: 'clipboard', restoreDelayMs: 100, expectedTarget: stranger }),
          ['target_changed', 'no_target', 'session_locked'],
          'deliver to a window that is not in front',
        );
      }),
    );

    t.it(
      'reports the foreground target and the lock state',
      withPlatform(async (p) => {
        const target = await p.focus.foregroundTarget();
        if (target !== null) {
          checkEqual(typeof target.handle, 'string', 'handle type');
          check([true, false, 'unknown'].includes(target.elevated), `elevated is ${String(target.elevated)}`);
        }
        checkEqual(typeof (await p.focus.isSessionLocked()), 'boolean', 'isSessionLocked()');
      }),
    );

    t.it(
      'copy either copies or says the clipboard is busy',
      withPlatform(async (p) => {
        const r = await p.paste.copy('contract copy');
        if (!r.ok) checkEqual(r.error, 'clipboard_busy', 'copy() error');
      }),
    );

    t.it(
      'reports a known status for every permission',
      withPlatform(async (p) => {
        for (const kind of KINDS) {
          check(STATUSES.includes(await p.permissions.status(kind)), `status(${kind})`);
          check(STATUSES.includes(await p.permissions.request(kind)), `request(${kind})`);
        }
      }),
    );

    t.it(
      'startup set then get round-trips',
      withPlatform(async (p) => {
        const before = await p.startup.get();
        try {
          checkOk(await p.startup.set(true), 'set(true)');
          checkEqual(await p.startup.get(), true, 'get() after set(true)');
          checkOk(await p.startup.set(false), 'set(false)');
          checkEqual(await p.startup.get(), false, 'get() after set(false)');
        } finally {
          await p.startup.set(before);
        }
      }),
    );
  });
}
