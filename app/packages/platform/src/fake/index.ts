// Fake Platform (SPEC §3.3) for core tests, the walking skeleton (S16a) and test mode (§3.4). Tests drive it with
// press/release, setForeground and the other controls, and read what it pasted or copied.
import type {
  ForegroundTarget,
  HotkeyId,
  KeyCombo,
  PasteError,
  PasteMethod,
  PasteOptions,
  PermissionKind,
  PermissionStatus,
  Platform,
  Result,
} from '@fluister/core/contracts/index';
import { CANCEL_COMBO } from '@fluister/core/settings/defaults';
import { isValidCombo } from '@fluister/core/settings/schema';

export interface FakePlatformOptions {
  os?: 'windows' | 'mac';
  keyUp?: boolean;
  methods?: PasteMethod[];
}

export interface ClipboardWrite {
  text: string;
  /** Every write carries the three opt-out formats (§4.7, rule §2.2). */
  excludedFromHistory: true;
  reason: 'paste' | 'restore' | 'copy';
}

export interface FakePlatform extends Platform {
  readonly control: FakePlatformControl;
}

export interface FakePlatformControl {
  /** Simulates the user pressing / releasing a registered shortcut. Returns false if it is not registered. */
  press(id: HotkeyId): boolean;
  release(id: HotkeyId): boolean;
  registered(): Map<HotkeyId, KeyCombo>;
  /** Combos another app already holds: register() returns `in_use`. */
  takenCombos: KeyCombo[];
  setForeground(target: ForegroundTarget | null): void;
  setLocked(locked: boolean): void;
  /** Whether Fluister itself runs elevated. */
  selfElevated: boolean;
  modifiersHeld: boolean;
  injectFails: boolean;
  clipboardBusy: boolean;
  /** The clipboard's text content, as other apps put it. */
  clipboard: string;
  readonly pasted: { text: string; method: PasteMethod }[];
  readonly clipboardWrites: ClipboardWrite[];
  /** How often the clipboard was read (only clipboard and shiftInsert delivery may read it). */
  clipboardReads: number;
  permissions: Map<PermissionKind, PermissionStatus>;
  readonly openedSettings: PermissionKind[];
  startupFails: boolean;
}

const comboKey = (c: KeyCombo): string => [...c.mods].sort().join('+') + '+' + c.key;

export function createFakePlatform(options: FakePlatformOptions = {}): FakePlatform {
  const os = options.os ?? 'windows';
  const methods: PasteMethod[] = options.methods ?? ['clipboard', 'shiftInsert', 'type', 'copyOnly'];
  const handlers = new Map<HotkeyId, { combo: KeyCombo; on: { down(): void; up(): void } }>();
  let foreground: ForegroundTarget | null = { handle: 'fake-window-1', elevated: false };
  let locked = false;
  let startup = false;

  const control: FakePlatformControl = {
    press(id) {
      const h = handlers.get(id);
      h?.on.down();
      return h !== undefined;
    },
    release(id) {
      const h = handlers.get(id);
      if (h !== undefined && options.keyUp !== false) h.on.up();
      return h !== undefined;
    },
    registered: () => new Map([...handlers].map(([id, h]) => [id, { mods: [...h.combo.mods], key: h.combo.key }])),
    takenCombos: [],
    setForeground(target) {
      foreground = target === null ? null : { ...target };
    },
    setLocked(value) {
      locked = value;
    },
    selfElevated: false,
    modifiersHeld: false,
    injectFails: false,
    clipboardBusy: false,
    clipboard: '',
    pasted: [],
    clipboardWrites: [],
    clipboardReads: 0,
    permissions: new Map<PermissionKind, PermissionStatus>(
      os === 'windows'
        ? [
            ['microphone', 'granted'],
            ['accessibility', 'not_needed'],
            ['inputMonitoring', 'not_needed'],
          ]
        : [
            ['microphone', 'unknown'],
            ['accessibility', 'unknown'],
            ['inputMonitoring', 'unknown'],
          ],
    ),
    openedSettings: [],
    startupFails: false,
  };

  async function deliver(text: string, opts: PasteOptions): Promise<Result<void, PasteError>> {
    if (opts.method === 'copyOnly' || !methods.includes(opts.method)) return fail('unsupported');
    if (opts.expectedTarget === null || foreground === null) return fail('no_target');
    if (foreground.handle !== opts.expectedTarget.handle) return fail('target_changed');
    if (foreground.elevated !== false && !control.selfElevated) return fail('target_elevated');
    if (locked) return fail('session_locked');
    if (control.modifiersHeld) return fail('modifiers_held');
    if (opts.method === 'type') {
      if (control.injectFails) return fail('inject_failed');
      control.pasted.push({ text, method: 'type' });
      return { ok: true, value: undefined };
    }
    control.clipboardReads++;
    const snapshot = control.clipboard;
    write(text, 'paste');
    if (control.injectFails) {
      write(snapshot, 'restore');
      return fail('inject_failed');
    }
    control.pasted.push({ text, method: opts.method });
    write(snapshot, 'restore');
    return { ok: true, value: undefined };
  }

  function write(text: string, reason: ClipboardWrite['reason']): void {
    control.clipboard = text;
    control.clipboardWrites.push({ text, excludedFromHistory: true, reason });
  }

  const platform: FakePlatform = {
    os,
    control,
    hotkeys: {
      capabilities: () => ({ keyUp: options.keyUp !== false, detectsConflicts: true }),
      register(id, combo, on) {
        const valid = id === 'cancel' ? comboKey(combo) === comboKey(CANCEL_COMBO) : isValidCombo(combo);
        if (!valid) return { ok: false, error: 'invalid' };
        const key = comboKey(combo);
        const usedHere = [...handlers].some(([other, h]) => other !== id && comboKey(h.combo) === key);
        if (usedHere || control.takenCombos.some((c) => comboKey(c) === key)) return { ok: false, error: 'in_use' };
        handlers.set(id, { combo: { mods: [...combo.mods], key: combo.key }, on });
        return { ok: true, value: undefined };
      },
      unregister(id) {
        handlers.delete(id);
      },
      unregisterAll() {
        handlers.clear();
      },
    },
    focus: {
      foregroundTarget: async () => (foreground === null ? null : { ...foreground }),
      isSessionLocked: async () => locked,
    },
    paste: {
      methods: () => [...methods],
      deliver,
      async copy(text) {
        if (control.clipboardBusy) return { ok: false, error: 'clipboard_busy' };
        write(text, 'copy');
        return { ok: true, value: undefined };
      },
    },
    permissions: {
      status: async (kind) => control.permissions.get(kind) ?? 'unknown',
      request: async (kind) => control.permissions.get(kind) ?? 'unknown',
      openSettings(kind) {
        control.openedSettings.push(kind);
      },
    },
    startup: {
      get: async () => startup,
      async set(enabled) {
        if (control.startupFails) return { ok: false, error: 'failed' };
        startup = enabled;
        return { ok: true, value: undefined };
      },
    },
  };
  return platform;
}

function fail(error: PasteError): Result<void, PasteError> {
  return { ok: false, error };
}
