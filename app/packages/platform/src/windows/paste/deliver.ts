// SPEC §4.7 on Windows: deliver(text, options) and copy(text), written against injected ports (ports.ts) so every
// branch can be tested with fakes. Never logs or keeps the text or the user's clipboard (rules §2.1, §2.2).
import type {
  ForegroundTarget,
  PasteError,
  PasteMethod,
  PasteOptions,
  Platform,
  Result,
} from '@fluister/core/contracts/index';
import { MAX_SNAPSHOT_BYTES, SNAPSHOT_TYPES, optOutTypes } from './formats';
import type { ClipboardEntry, KeyChord, WindowsPasteDeps } from './ports';

/** §4.7 step 3: wait at most this long for the user to let go of every modifier. */
export const MODIFIER_WAIT_MS = 1000;
export const MODIFIER_POLL_MS = 10;
/** Another app may hold the clipboard open for a moment: a write is tried this often, this far apart. */
export const WRITE_ATTEMPTS = 3;
export const WRITE_RETRY_MS = 30;

const METHODS: readonly PasteMethod[] = ['clipboard', 'shiftInsert', 'type', 'copyOnly'];
const CHORD: Partial<Record<PasteMethod, KeyChord>> = { clipboard: 'ctrlV', shiftInsert: 'shiftInsert' };

/** The `restore` field of the `delivery` log event (§6). */
export type RestoreOutcome = 'restored' | 'skipped_changed' | 'skipped_large' | 'none';

interface Outcome {
  result: Result<void, PasteError>;
  restore: RestoreOutcome;
  waitModifiersMs: number | null;
}

export type WindowsPaste = Platform['paste'] & {
  /** Resolves when no delivery or copy is running (for quit). */
  idle(): Promise<void>;
};

export function createWindowsPaste(deps: WindowsPasteDeps): WindowsPaste {
  const { clipboard, keys, checks, logger } = deps;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? (() => performance.now());

  // Deliveries and copies run one at a time, so a copy never lands between a paste and its restore.
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(op: () => Promise<T>): Promise<T> {
    const run = queue.then(op, op);
    queue = run.catch(() => undefined);
    return run;
  }

  const optOutEntries = (allowLocalHistory: boolean): ClipboardEntry[] =>
    optOutTypes(allowLocalHistory).map((type) => ({ type, data: new Uint8Array(4) })); // DWORD 0

  async function write(entries: ClipboardEntry[]): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      try {
        await clipboard.write(entries);
        return true;
      } catch (err) {
        if (attempt >= WRITE_ATTEMPTS) {
          logger.error('clipboard_busy', err);
          return false;
        }
        await sleep(WRITE_RETRY_MS);
      }
    }
  }

  async function waitForModifiers(): Promise<{ ok: boolean; ms: number }> {
    const start = now();
    for (;;) {
      const ms = Math.round(now() - start);
      if (!checks.anyModifierDown()) return { ok: true, ms };
      if (ms >= MODIFIER_WAIT_MS) return { ok: false, ms };
      await sleep(MODIFIER_POLL_MS);
    }
  }

  const fail = (
    error: PasteError,
    restore: RestoreOutcome = 'none',
    waitModifiersMs: number | null = null,
  ): Outcome => ({
    result: { ok: false, error },
    restore,
    waitModifiersMs,
  });

  /** Step 2's checks of the desktop. Asked again after the waits, because focus and the lock can change meanwhile. */
  async function refusal(expected: ForegroundTarget): Promise<PasteError | null> {
    // Checked before the target: while locked, the window in front is the lock screen, and this is the real reason.
    if (await checks.isSessionLocked()) return 'session_locked';
    const target = await checks.foregroundTarget();
    if (target === null || target.handle !== expected.handle) return 'target_changed';
    if (target.elevated !== false && !checks.selfElevated()) return 'target_elevated';
    return null;
  }

  async function run(text: string, options: PasteOptions): Promise<Outcome> {
    // Step 2: refuse without touching the clipboard.
    const typing = options.method === 'type';
    const chord = CHORD[options.method];
    if (chord === undefined && !typing) return fail('unsupported');
    const expected = options.expectedTarget;
    if (expected === null) return fail('no_target');
    const refused = await refusal(expected);
    if (refused !== null) return fail(refused);

    // Step 3.
    const mods = await waitForModifiers();
    if (!mods.ok) return fail('modifiers_held', 'none', mods.ms);
    // The wait can take a second: the keys must not follow the focus to another window.
    const refusedAfterWait = await refusal(expected);
    if (refusedAfterWait !== null) return fail(refusedAfterWait, 'none', mods.ms);

    // Step 5 (type): the keys carry the text itself, so there is no clipboard to snapshot, write or restore.
    if (typing) {
      let refusedBeforeTyping: PasteError | null;
      try {
        refusedBeforeTyping = await refusal(expected);
      } catch (err) {
        logger.error('internal', err);
        refusedBeforeTyping = 'inject_failed';
      }
      if (refusedBeforeTyping !== null) return fail(refusedBeforeTyping, 'none', mods.ms);
      let typed: boolean;
      try {
        typed = keys.typeText?.(text) ?? false;
      } catch (err) {
        logger.error('internal', err);
        typed = false;
      }
      return typed
        ? { result: { ok: true, value: undefined }, restore: 'none', waitModifiersMs: mods.ms }
        : fail('inject_failed', 'none', mods.ms);
    }
    if (chord === undefined) return fail('unsupported');

    // Step 4: snapshot (memory only), our text with its opt-outs in one write, the keys, then restore.
    let snapshot: ClipboardEntry[] | null;
    try {
      const entries = await clipboard.read(SNAPSHOT_TYPES);
      const bytes = entries.reduce(
        (n, e) => n + (typeof e.data === 'string' ? e.data.length * 2 : e.data.byteLength),
        0,
      );
      snapshot = bytes > MAX_SNAPSHOT_BYTES ? null : entries;
    } catch (err) {
      // Unreadable now means it could not be put back afterwards: do not paste; the caller copies instead.
      logger.error('clipboard_busy', err);
      return fail('inject_failed', 'none', mods.ms);
    }

    const allowLocalHistory = options.clipboardHistory ?? true;
    if (!(await write([{ type: 'text/plain', data: text }, ...optOutEntries(allowLocalHistory)]))) {
      return fail('inject_failed', 'none', mods.ms);
    }
    const putBack = async (): Promise<RestoreOutcome> =>
      snapshot === null ? 'skipped_large' : (await write([...snapshot, ...optOutEntries(false)])) ? 'restored' : 'none';

    // From here on our text is on the clipboard: a failing Win32 call must still lead to the restore.
    let written: number;
    try {
      written = clipboard.sequenceNumber();
    } catch (err) {
      logger.error('internal', err);
      return fail('inject_failed', await putBack(), mods.ms);
    }
    // Restores only while the clipboard still holds what we wrote.
    const restoreIfOurs = async (): Promise<RestoreOutcome> =>
      snapshot !== null && clipboard.sequenceNumber() !== written ? 'skipped_changed' : await putBack();

    // Once more right before the keys: reading and writing the clipboard took time too.
    let refusedBeforeKeys: PasteError | null;
    try {
      refusedBeforeKeys = await refusal(expected);
    } catch (err) {
      logger.error('internal', err);
      refusedBeforeKeys = 'inject_failed';
    }
    if (refusedBeforeKeys !== null) return fail(refusedBeforeKeys, await restoreIfOurs(), mods.ms);

    let sent: boolean;
    try {
      sent = keys.send(chord);
    } catch (err) {
      logger.error('internal', err);
      sent = false;
    }
    await sleep(options.restoreDelayMs);
    const restore = await restoreIfOurs();

    return sent
      ? { result: { ok: true, value: undefined }, restore, waitModifiersMs: mods.ms }
      : fail('inject_failed', restore, mods.ms);
  }

  async function deliver(text: string, options: PasteOptions): Promise<Result<void, PasteError>> {
    return serial(async () => {
      let outcome: Outcome;
      try {
        outcome = await run(text, options);
      } catch (err) {
        // deliver never throws (§3.3): a failed check or port counts as a failed paste; the caller copies.
        logger.error('internal', err);
        outcome = fail('inject_failed');
      }
      logger.event('delivery', {
        method: options.method,
        result: outcome.result.ok ? 'pasted' : 'error',
        error: outcome.result.ok ? null : outcome.result.error,
        restore: outcome.restore,
        waitModifiersMs: outcome.waitModifiersMs,
      });
      return outcome.result;
    });
  }

  async function copy(text: string, options?: { clipboardHistory: boolean }): Promise<Result<void, 'clipboard_busy'>> {
    return serial(async () => {
      const allowLocalHistory = options?.clipboardHistory ?? true;
      const ok = await write([{ type: 'text/plain', data: text }, ...optOutEntries(allowLocalHistory)]);
      return ok ? { ok: true, value: undefined } : { ok: false, error: 'clipboard_busy' };
    });
  }

  return {
    methods: () => [...METHODS],
    deliver,
    copy,
    idle: () => serial(async () => undefined),
  };
}
