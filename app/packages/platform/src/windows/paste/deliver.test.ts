// SPEC §4.7 and §8.4 "Delivery": every branch of deliver() and copy() on Windows, with fake Win32 ports and fake checks.
import { FakeLogger } from '@fluister/core/contracts/fakes/index';
import type { ForegroundTarget, PasteOptions } from '@fluister/core/contracts/index';
import { describe, expect, it } from 'vitest';
import { MODIFIER_WAIT_MS, WRITE_ATTEMPTS, createWindowsPaste } from './deliver';
import { CLOUD_OPT_OUT, HISTORY_OPT_OUTS, MAX_SNAPSHOT_BYTES, SNAPSHOT_TYPES, rawFormat } from './formats';
import type { ClipboardEntry, ClipboardPort, KeyChord, KeySender, PasteChecks } from './ports';

const MARKER = 'S13-DICTATED-7f3a';
const USER_MARKER = 'S13-USER-CLIPBOARD-91c2';
const ALL_OPT_OUTS = [CLOUD_OPT_OUT, ...HISTORY_OPT_OUTS];
const TARGET: ForegroundTarget = { handle: 'hwnd-1', elevated: false };

class FakeClipboard implements ClipboardPort {
  content = new Map<string, string | Uint8Array>();
  seq = 1;
  reads = 0;
  readTypes: string[][] = [];
  writes: ClipboardEntry[][] = [];
  failWrites = 0;
  failRead = false;

  read(types: readonly string[]): Promise<ClipboardEntry[]> {
    this.reads++;
    this.readTypes.push([...types]);
    if (this.failRead) return Promise.reject(new Error(`busy ${USER_MARKER}`));
    return Promise.resolve(
      types.flatMap((type) => (this.content.has(type) ? [{ type, data: this.content.get(type)! }] : [])),
    );
  }

  write(entries: readonly ClipboardEntry[]): Promise<void> {
    if (this.failWrites > 0) {
      this.failWrites--;
      return Promise.reject(new Error('OpenClipboard failed'));
    }
    this.writes.push(entries.map((e) => ({ ...e })));
    this.content = new Map(entries.map((e) => [e.type, e.data]));
    this.seq++;
    return Promise.resolve();
  }

  /** Another app writes the clipboard. */
  external(text: string): void {
    this.content = new Map([['text/plain', text]]);
    this.seq++;
  }

  sequenceNumber(): number {
    return this.seq;
  }
}

function setup(opts: { modifiersDownForMs?: number } = {}) {
  const clipboard = new FakeClipboard();
  clipboard.content.set('text/plain', USER_MARKER);
  clipboard.content.set('text/html', `<b>${USER_MARKER}</b>`);
  const sent: KeyChord[] = [];
  const timeline: string[] = [];
  const keys: KeySender & { result: boolean; typed: string[]; typeText(text: string): boolean } = {
    result: true,
    typed: [],
    typeText(text: string) {
      this.typed.push(text);
      timeline.push('keys:type');
      return this.result;
    },
    send(chord) {
      sent.push(chord);
      timeline.push(`keys:${chord}`);
      return this.result;
    },
  };
  let time = 0;
  const control = {
    foreground: { ...TARGET } as ForegroundTarget | null,
    locked: false,
    selfElevated: false,
    throwIn: null as null | 'foreground' | 'locked',
    /** Runs at the end of each sleep, e.g. to have another app write the clipboard during the restore delay. */
    duringSleep: (_ms: number) => {},
  };
  const modifiersUpAt = opts.modifiersDownForMs ?? 0;
  const checks: PasteChecks = {
    foregroundTarget: async () => {
      if (control.throwIn === 'foreground') throw new Error('GetForegroundWindow');
      return control.foreground;
    },
    isSessionLocked: async () => {
      if (control.throwIn === 'locked') throw new Error('lock check');
      return control.locked;
    },
    anyModifierDown: () => time < modifiersUpAt,
    selfElevated: () => control.selfElevated,
  };
  const logger = new FakeLogger();
  const sleeps: number[] = [];
  const paste = createWindowsPaste({
    clipboard,
    keys,
    checks,
    logger,
    now: () => time,
    sleep: async (ms) => {
      sleeps.push(ms);
      timeline.push(`sleep:${ms}`);
      time += ms;
      control.duringSleep(ms);
    },
  });
  const origWrite = clipboard.write.bind(clipboard);
  clipboard.write = (entries) => {
    timeline.push('write');
    return origWrite(entries);
  };
  return { paste, clipboard, keys, sent, control, logger, sleeps, timeline };
}

const options = (over: Partial<PasteOptions> = {}): PasteOptions => ({
  method: 'clipboard',
  restoreDelayMs: 500,
  expectedTarget: { ...TARGET },
  ...over,
});
const types = (entries: ClipboardEntry[]) => entries.map((e) => e.type).sort();
const isDwordZero = (e: ClipboardEntry) =>
  e.data instanceof Uint8Array && e.data.length === 4 && e.data.every((b) => b === 0);
const lastDelivery = (logger: FakeLogger) => logger.events('delivery').at(-1)?.fields;

describe('Windows paste: methods', () => {
  it('offers clipboard, shiftInsert, type and copyOnly', () => {
    expect(setup().paste.methods()).toEqual(['clipboard', 'shiftInsert', 'type', 'copyOnly']);
  });
});

describe('Windows paste: refusals that never touch the clipboard (§4.7 step 2)', () => {
  const cases: [string, (s: ReturnType<typeof setup>) => PasteOptions, string][] = [
    ['copyOnly', () => options({ method: 'copyOnly' }), 'unsupported'],
    ['no expected target', () => options({ expectedTarget: null }), 'no_target'],
    [
      'another window in front',
      (s) => {
        s.control.foreground = { handle: 'hwnd-2', elevated: false };
        return options();
      },
      'target_changed',
    ],
    [
      'no window in front',
      (s) => {
        s.control.foreground = null;
        return options();
      },
      'target_changed',
    ],
    [
      'elevated target',
      (s) => {
        s.control.foreground = { ...TARGET, elevated: true };
        return options();
      },
      'target_elevated',
    ],
    [
      'target of unknown elevation',
      (s) => {
        s.control.foreground = { ...TARGET, elevated: 'unknown' };
        return options();
      },
      'target_elevated',
    ],
    [
      'session locked',
      (s) => {
        s.control.locked = true;
        return options();
      },
      'session_locked',
    ],
    [
      'session locked, lock screen in front',
      (s) => {
        s.control.locked = true;
        s.control.foreground = { handle: 'lock-screen', elevated: 'unknown' };
        return options();
      },
      'session_locked',
    ],
  ];

  it.each(cases)('%s → %s', async (_label, arrange, error) => {
    const s = setup();
    const r = await s.paste.deliver(MARKER, arrange(s));
    expect(r).toEqual({ ok: false, error });
    expect(s.clipboard.reads).toBe(0);
    expect(s.clipboard.writes).toEqual([]);
    expect(s.sent).toEqual([]);
    expect(s.clipboard.content.get('text/plain')).toBe(USER_MARKER);
    expect(lastDelivery(s.logger)).toMatchObject({ result: 'error', error, restore: 'none' });
  });

  it('pastes into an elevated target when Fluister itself is elevated', async () => {
    const s = setup();
    s.control.selfElevated = true;
    s.control.foreground = { ...TARGET, elevated: true };
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: true, value: undefined });
    expect(s.sent).toEqual(['ctrlV']);
  });
});

describe('Windows paste: modifiers (§4.7 step 3)', () => {
  it('waits until the modifiers are up, then pastes', async () => {
    const s = setup({ modifiersDownForMs: 300 });
    expect((await s.paste.deliver(MARKER, options())).ok).toBe(true);
    expect(s.timeline.indexOf('keys:ctrlV')).toBeGreaterThan(s.timeline.indexOf('sleep:10'));
    const waited = lastDelivery(s.logger)?.waitModifiersMs as number;
    expect(waited).toBeGreaterThanOrEqual(300);
    expect(waited).toBeLessThan(MODIFIER_WAIT_MS);
  });

  it('gives up after 1 s with modifiers_held, without touching the clipboard', async () => {
    const s = setup({ modifiersDownForMs: 60_000 });
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: false, error: 'modifiers_held' });
    expect(s.clipboard.reads).toBe(0);
    expect(s.clipboard.writes).toEqual([]);
    expect(s.sent).toEqual([]);
    expect(lastDelivery(s.logger)?.waitModifiersMs).toBe(MODIFIER_WAIT_MS);
  });

  it('does not wait when no modifier is down', async () => {
    const s = setup();
    await s.paste.deliver(MARKER, options());
    expect(s.sleeps).toEqual([500]);
    expect(lastDelivery(s.logger)?.waitModifiersMs).toBe(0);
  });
});

describe('Windows paste: the desktop changes while a delivery is under way (§4.7 step 2)', () => {
  type Setup = ReturnType<typeof setup>;
  const changes: [string, (s: Setup) => void, string][] = [
    [
      'focus moves to another window',
      (s) => (s.control.foreground = { handle: 'hwnd-2', elevated: false }),
      'target_changed',
    ],
    ['the session locks', (s) => (s.control.locked = true), 'session_locked'],
    ['the target turns out elevated', (s) => (s.control.foreground = { ...TARGET, elevated: true }), 'target_elevated'],
  ];
  const untouchedUserClipboard = (s: Setup) => {
    expect(s.sent).toEqual([]);
    expect(s.clipboard.content.get('text/plain')).toBe(USER_MARKER);
    expect(s.clipboard.content.get('text/html')).toBe(`<b>${USER_MARKER}</b>`);
  };
  /** Runs `change` once our text is written and its sequence number noted: only the check before the keys is left. */
  const afterOurWrite = (s: Setup, change: () => void) => {
    const read = s.clipboard.sequenceNumber.bind(s.clipboard);
    let done = false;
    s.clipboard.sequenceNumber = () => {
      const seq = read();
      if (!done) {
        done = true;
        change();
      }
      return seq;
    };
  };

  it.each(changes)('%s during the modifier wait → no clipboard access, no keys', async (_label, change, error) => {
    const s = setup({ modifiersDownForMs: 300 });
    s.control.duringSleep = () => change(s);
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: false, error });
    expect(s.clipboard.reads).toBe(0);
    expect(s.clipboard.writes).toEqual([]);
    untouchedUserClipboard(s);
    expect(lastDelivery(s.logger)).toMatchObject({ result: 'error', error, restore: 'none', waitModifiersMs: 300 });
  });

  it.each(changes)('%s after our text is written → no keys, clipboard restored', async (_label, change, error) => {
    const s = setup();
    afterOurWrite(s, () => change(s));
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: false, error });
    expect(s.clipboard.writes).toHaveLength(2);
    untouchedUserClipboard(s);
    expect(lastDelivery(s.logger)).toMatchObject({ result: 'error', error, restore: 'restored' });
  });

  it('restores when the check before the keys throws', async () => {
    const s = setup();
    afterOurWrite(s, () => (s.control.throwIn = 'foreground'));
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: false, error: 'inject_failed' });
    untouchedUserClipboard(s);
    expect(s.logger.errors()).toEqual(['internal']);
  });

  it("leaves another app's clipboard alone when it refuses before the keys", async () => {
    const s = setup();
    afterOurWrite(s, () => {
      s.control.locked = true;
      s.clipboard.external('copied by another app');
    });
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: false, error: 'session_locked' });
    expect(s.sent).toEqual([]);
    expect(s.clipboard.content.get('text/plain')).toBe('copied by another app');
    expect(lastDelivery(s.logger)?.restore).toBe('skipped_changed');
  });
});

describe('Windows paste: clipboard and shiftInsert (§4.7 step 4)', () => {
  it('snapshots, writes the text, sends Ctrl+V, waits restoreDelayMs and restores', async () => {
    const s = setup();
    expect(await s.paste.deliver(MARKER, options({ restoreDelayMs: 700 }))).toEqual({ ok: true, value: undefined });
    expect(s.clipboard.reads).toBe(1);
    expect(s.timeline).toEqual(['write', 'keys:ctrlV', 'sleep:700', 'write']);
    expect(s.clipboard.writes[0]?.find((e) => e.type === 'text/plain')?.data).toBe(MARKER);
    // The user's content is back, and the dictation is not.
    expect(s.clipboard.content.get('text/plain')).toBe(USER_MARKER);
    expect(s.clipboard.content.get('text/html')).toBe(`<b>${USER_MARKER}</b>`);
    expect(lastDelivery(s.logger)).toEqual({
      method: 'clipboard',
      result: 'pasted',
      error: null,
      restore: 'restored',
      waitModifiersMs: 0,
    });
  });

  it('sends Shift+Insert for shiftInsert', async () => {
    const s = setup();
    expect((await s.paste.deliver(MARKER, options({ method: 'shiftInsert' }))).ok).toBe(true);
    expect(s.sent).toEqual(['shiftInsert']);
    expect(s.clipboard.content.get('text/plain')).toBe(USER_MARKER);
  });

  it('snapshots only the §4.7 formats and restores exactly those', async () => {
    const s = setup();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const effect = new Uint8Array([5, 0, 0, 0]);
    s.clipboard.content.set('image/png', png);
    s.clipboard.content.set(rawFormat('Preferred DropEffect'), effect);
    s.clipboard.content.set(rawFormat('Ole Private Data'), new Uint8Array(8));
    await s.paste.deliver(MARKER, options());
    expect(s.clipboard.readTypes).toEqual([[...SNAPSHOT_TYPES]]);
    const restore = s.clipboard.writes[1]!;
    expect(types(restore)).toEqual(
      ['text/plain', 'text/html', 'image/png', rawFormat('Preferred DropEffect'), ...ALL_OPT_OUTS].sort(),
    );
    expect(restore.find((e) => e.type === 'image/png')?.data).toEqual(png);
    expect(restore.find((e) => e.type === rawFormat('Preferred DropEffect'))?.data).toEqual(effect);
  });

  it('restores an empty clipboard as the opt-out formats only', async () => {
    const s = setup();
    s.clipboard.content.clear();
    await s.paste.deliver(MARKER, options());
    expect(types(s.clipboard.writes[1]!)).toEqual([...ALL_OPT_OUTS].sort());
    expect(s.clipboard.content.has('text/plain')).toBe(false);
  });

  it('does not restore when the sequence number changed during the delay', async () => {
    const s = setup();
    s.control.duringSleep = () => s.clipboard.external('copied by the user meanwhile');
    expect((await s.paste.deliver(MARKER, options())).ok).toBe(true);
    expect(s.clipboard.writes).toHaveLength(1);
    expect(s.clipboard.content.get('text/plain')).toBe('copied by the user meanwhile');
    expect(lastDelivery(s.logger)?.restore).toBe('skipped_changed');
  });

  it('skips the snapshot above 20 MB: pastes, restores nothing, logs skipped_large', async () => {
    const s = setup();
    s.clipboard.content.set('image/png', new Uint8Array(MAX_SNAPSHOT_BYTES));
    expect((await s.paste.deliver(MARKER, options())).ok).toBe(true);
    expect(s.sent).toEqual(['ctrlV']);
    expect(s.clipboard.writes).toHaveLength(1);
    expect(lastDelivery(s.logger)?.restore).toBe('skipped_large');
  });

  it('still restores a snapshot of exactly 20 MB', async () => {
    const s = setup();
    s.clipboard.content.clear();
    s.clipboard.content.set('image/png', new Uint8Array(MAX_SNAPSHOT_BYTES));
    await s.paste.deliver(MARKER, options());
    expect(s.clipboard.writes).toHaveLength(2);
    expect(lastDelivery(s.logger)?.restore).toBe('restored');
  });

  it('reports inject_failed when SendInput inserts nothing, and still restores', async () => {
    const s = setup();
    s.keys.result = false;
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: false, error: 'inject_failed' });
    expect(s.clipboard.content.get('text/plain')).toBe(USER_MARKER);
    expect(lastDelivery(s.logger)).toMatchObject({ result: 'error', error: 'inject_failed', restore: 'restored' });
  });

  it('restores when SendInput throws', async () => {
    const s = setup();
    s.keys.send = () => {
      throw new Error('koffi');
    };
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: false, error: 'inject_failed' });
    expect(s.clipboard.content.get('text/plain')).toBe(USER_MARKER);
    expect(s.logger.errors()).toEqual(['internal']);
  });

  it('restores at once, without keys, when the sequence number cannot be read', async () => {
    const s = setup();
    const seq = s.clipboard.sequenceNumber.bind(s.clipboard);
    let calls = 0;
    s.clipboard.sequenceNumber = () => {
      if (++calls === 1) throw new Error('koffi');
      return seq();
    };
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: false, error: 'inject_failed' });
    expect(s.sent).toEqual([]);
    expect(s.clipboard.content.get('text/plain')).toBe(USER_MARKER);
    expect(lastDelivery(s.logger)?.restore).toBe('restored');
  });

  it('does not paste when the clipboard cannot be read', async () => {
    const s = setup();
    s.clipboard.failRead = true;
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: false, error: 'inject_failed' });
    expect(s.clipboard.writes).toEqual([]);
    expect(s.sent).toEqual([]);
    expect(s.logger.errors()).toEqual(['clipboard_busy']);
  });

  it('retries a busy clipboard, then pastes', async () => {
    const s = setup();
    s.clipboard.failWrites = WRITE_ATTEMPTS - 1;
    expect((await s.paste.deliver(MARKER, options())).ok).toBe(true);
    expect(s.sent).toEqual(['ctrlV']);
  });

  it('does not send keys when the text cannot be written', async () => {
    const s = setup();
    s.clipboard.failWrites = WRITE_ATTEMPTS;
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: false, error: 'inject_failed' });
    expect(s.sent).toEqual([]);
    expect(s.clipboard.content.get('text/plain')).toBe(USER_MARKER);
    expect(s.logger.errors()).toEqual(['clipboard_busy']);
  });

  it.each(['foreground', 'locked'] as const)('never throws when the %s check throws', async (where) => {
    const s = setup();
    s.control.throwIn = where;
    expect(await s.paste.deliver(MARKER, options())).toEqual({ ok: false, error: 'inject_failed' });
    expect(s.clipboard.writes).toEqual([]);
    expect(s.logger.errors()).toEqual(['internal']);
  });
});

describe('Windows paste: opt-out formats and paste.clipboardHistory (rule §2.2, D25)', () => {
  const optOuts = (entries: ClipboardEntry[]) => entries.filter((e) => ALL_OPT_OUTS.includes(e.type));

  it.each([
    ['on', true, [CLOUD_OPT_OUT]],
    ['unset (defaults to on)', undefined, [CLOUD_OPT_OUT]],
    ['off', false, ALL_OPT_OUTS],
  ] as const)(
    'history %s: the dictation carries the right opt-outs, the restore all three',
    async (_l, history, expected) => {
      const s = setup();
      await s.paste.deliver(MARKER, options({ clipboardHistory: history }));
      const [text, restore] = s.clipboard.writes;
      expect(
        optOuts(text!)
          .map((e) => e.type)
          .sort(),
      ).toEqual([...expected].sort());
      expect(optOuts(text!).every(isDwordZero)).toBe(true);
      expect(
        optOuts(restore!)
          .map((e) => e.type)
          .sort(),
      ).toEqual([...ALL_OPT_OUTS].sort());
      expect(optOuts(restore!).every(isDwordZero)).toBe(true);
    },
  );

  it.each([
    ['on', { clipboardHistory: true }, [CLOUD_OPT_OUT]],
    ['unset (defaults to on)', undefined, [CLOUD_OPT_OUT]],
    ['off', { clipboardHistory: false }, ALL_OPT_OUTS],
  ] as const)(
    'copy with history %s writes the text and the right opt-outs, nothing else',
    async (_l, opts, expected) => {
      const s = setup();
      expect(await s.paste.copy(MARKER, opts)).toEqual({ ok: true, value: undefined });
      expect(s.clipboard.writes).toHaveLength(1);
      const written = s.clipboard.writes[0]!;
      expect(types(written)).toEqual(['text/plain', ...expected].sort());
      expect(written.find((e) => e.type === 'text/plain')?.data).toBe(MARKER);
      expect(optOuts(written).every(isDwordZero)).toBe(true);
    },
  );
});

describe('Windows paste: copy()', () => {
  it('never reads the clipboard and sends no keys', async () => {
    const s = setup();
    await s.paste.copy(MARKER);
    expect(s.clipboard.reads).toBe(0);
    expect(s.sent).toEqual([]);
  });

  it('returns clipboard_busy when every write fails', async () => {
    const s = setup();
    s.clipboard.failWrites = WRITE_ATTEMPTS;
    expect(await s.paste.copy(MARKER)).toEqual({ ok: false, error: 'clipboard_busy' });
    expect(s.clipboard.content.get('text/plain')).toBe(USER_MARKER);
  });

  it('waits for a running delivery to restore first', async () => {
    const s = setup();
    const delivering = s.paste.deliver(MARKER, options());
    const copying = s.paste.copy('copied after');
    await Promise.all([delivering, copying, s.paste.idle()]);
    expect(s.timeline).toEqual(['write', 'keys:ctrlV', 'sleep:500', 'write', 'write']);
    expect(s.clipboard.content.get('text/plain')).toBe('copied after');
  });
});

describe('Windows paste: privacy (rule §2.1)', () => {
  it('logs neither the dictation nor the clipboard content, on success and on failure', async () => {
    const s = setup();
    await s.paste.deliver(MARKER, options());
    s.control.duringSleep = () => s.clipboard.external(USER_MARKER);
    await s.paste.deliver(MARKER, options());
    s.clipboard.failRead = true;
    await s.paste.deliver(MARKER, options());
    s.clipboard.failRead = false;
    s.clipboard.failWrites = WRITE_ATTEMPTS;
    await s.paste.copy(MARKER);
    const fields = s.logger
      .events()
      .map((e) => JSON.stringify(e.fields))
      .join('\n');
    expect(fields).not.toContain(MARKER);
    expect(fields).not.toContain(USER_MARKER);
    // Error records keep the error object; the Logger (S4) writes only its code, name and stack for foreign errors.
    expect(s.logger.events().every((e) => e.name === 'delivery')).toBe(true);
  });
});

describe('Windows paste: type method (§4.7 step 5)', () => {
  const typeOpts = (over: Partial<PasteOptions> = {}) => options({ method: 'type', ...over });

  it('types the text and never reads, writes or restores the clipboard', async () => {
    const s = setup();
    const r = await s.paste.deliver(MARKER, typeOpts());
    expect(r).toEqual({ ok: true, value: undefined });
    expect(s.keys.typed).toEqual([MARKER]);
    expect(s.sent).toEqual([]);
    expect(s.clipboard.reads).toBe(0);
    expect(s.clipboard.writes).toEqual([]);
    expect(s.clipboard.content.get('text/plain')).toBe(USER_MARKER);
    expect(s.sleeps).not.toContain(500);
    expect(lastDelivery(s.logger)).toMatchObject({ method: 'type', result: 'pasted', restore: 'none' });
  });

  it('refuses without typing when another window is in front', async () => {
    const s = setup();
    s.control.foreground = { handle: 'hwnd-2', elevated: false };
    const r = await s.paste.deliver(MARKER, typeOpts());
    expect(r).toEqual({ ok: false, error: 'target_changed' });
    expect(s.keys.typed).toEqual([]);
  });

  it('refuses without a target, and when modifiers stay down', async () => {
    const a = setup();
    expect(await a.paste.deliver(MARKER, typeOpts({ expectedTarget: null }))).toEqual({
      ok: false,
      error: 'no_target',
    });
    const b = setup({ modifiersDownForMs: MODIFIER_WAIT_MS + 500 });
    expect(await b.paste.deliver(MARKER, typeOpts())).toEqual({ ok: false, error: 'modifiers_held' });
    expect(b.keys.typed).toEqual([]);
  });

  it('reports inject_failed when SendInput inserts nothing', async () => {
    const s = setup();
    s.keys.result = false;
    expect(await s.paste.deliver(MARKER, typeOpts())).toEqual({ ok: false, error: 'inject_failed' });
  });

  it('does not keep or log the text', async () => {
    const s = setup();
    await s.paste.deliver(MARKER, typeOpts());
    expect(JSON.stringify(s.logger.events('delivery'))).not.toContain(MARKER);
  });
});
