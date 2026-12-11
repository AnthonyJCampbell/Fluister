// SPEC §4.1 invariants, checked model-based with fast-check: random sequences of every input the machine can get
// (keys, Esc, frames, mic loss, suspend, lock, time, scripted pipeline and paste outcomes, promise interleavings).
// After every step and at every state change:
//   1. at most one recording at a time;
//   2. every path back to idle has discarded the dictation's audio;
//   3. at most one `deliver` and one `copy` per dictation;
//   4. Esc is registered exactly when the state is recording or transcribing;
//   5. no transcript text ever reaches the Logger.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FakeTranscriber } from '../contracts/fakes/index';
import type { EngineError } from '../contracts/engine';
import type { Language } from '../contracts/types';
import { frame, setup, type Harness } from './test-support/harness';
import type { DictationEffect } from './types';

const MARKER = 'TRANSCRIPT-MARKER';

type Outcome = 'text' | 'empty' | 'no_speech' | EngineError;

/** A FakeTranscriber that tracks whether the current dictation's audio was discarded and scripts a unique text. */
class TrackingTranscriber extends FakeTranscriber {
  outcome: Outcome = 'text';
  /** Per dictationId: begun and not yet discarded (finish resolved or abort called). */
  readonly holding = new Set<string>();
  private currentId: string | null = null;

  override begin(id: string, options: { language: Language; quality: 'fast' | 'accurate'; live: boolean }): void {
    super.begin(id, options);
    this.currentId = id;
    this.holding.add(id);
    if (this.outcome === 'text') this.setResult(`${MARKER}-${id}-é`);
    else if (this.outcome === 'empty') this.setResult(' ');
    else this.setResult(this.outcome);
  }

  override async finish(signal: AbortSignal, onProgress?: (fraction: number) => void) {
    const id = this.currentId;
    const r = await super.finish(signal, onProgress);
    if (id !== null) this.holding.delete(id);
    return r;
  }

  override abort(): void {
    super.abort();
    if (this.currentId !== null) this.holding.delete(this.currentId);
  }
}

interface World {
  h: Harness;
  t: TrackingTranscriber;
  violations: string[];
  delivers: Map<string, number>;
  copies: Map<string, number>;
  /** The dictation of the last non-idle state effect. */
  active: string | null;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 40; i++) await Promise.resolve();
}

function newWorld(): World {
  const t = new TrackingTranscriber();
  const w: World = {
    h: undefined as unknown as Harness,
    t,
    violations: [],
    delivers: new Map(),
    copies: new Map(),
    active: null,
  };
  const h = setup(undefined, { transcriber: t, onEmit: (e) => onState(w, e) });
  w.h = h;
  const { paste } = h.platform;
  const deliver = paste.deliver;
  paste.deliver = (text, options) => {
    w.delivers.set(text, (w.delivers.get(text) ?? 0) + 1);
    return deliver(text, options);
  };
  const copy = paste.copy;
  paste.copy = (text) => {
    w.copies.set(text, (w.copies.get(text) ?? 0) + 1);
    return copy(text);
  };
  const start = h.recorder.start.bind(h.recorder);
  h.recorder.start = (id, device) => {
    if (h.recorder.isRecording) w.violations.push(`1: recorder.start(${id}) while another recording is open`);
    return start(id, device);
  };
  return w;
}

/** Checked at the moment of every state change, before anything else runs. */
function onState(w: World, e: DictationEffect): void {
  if (e.type !== 'state') return;
  const { h, t } = w;
  checkEsc(w, e.state);
  if (e.state === 'idle' || e.state === 'delivering') {
    const id = w.active;
    if (id !== null && t.holding.has(id)) w.violations.push(`2: ${id} reached ${e.state} holding audio`);
    if (h.recorder.isRecording) w.violations.push(`2: microphone open in ${e.state}`);
  }
  w.active = e.state === 'idle' ? null : e.dictationId;
}

function checkEsc(w: World, state: string): void {
  const registered = w.h.platform.control.registered().has('cancel') ?? false;
  const want = state === 'recording' || state === 'transcribing';
  if (registered !== want) w.violations.push(`4: Esc registered=${registered} in ${state}`);
}

function checkAll(w: World): void {
  const { h } = w;
  const state = h.m.state();
  checkEsc(w, state);
  if (h.recorder.isRecording && state !== 'recording') w.violations.push(`1: microphone open in ${state}`);
  for (const [text, count] of w.delivers) if (count > 1) w.violations.push(`3: deliver ×${count} for ${text}`);
  for (const [text, count] of w.copies) if (count > 1) w.violations.push(`3: copy ×${count} for ${text}`);
  if (h.logger.text().includes(MARKER)) w.violations.push('5: transcript text reached the Logger');
}

type Cmd = fc.AsyncCommand<object, World>;

function cmd(name: string, run: (w: World) => void | Promise<void>): Cmd {
  return {
    check: () => true,
    async run(_m, w) {
      await run(w);
      checkAll(w);
      expect(w.violations).toEqual([]);
    },
    toString: () => name,
  };
}

const OUTCOMES: Outcome[] = [
  'text',
  'text',
  'text',
  'empty',
  'no_speech',
  'timeout',
  'no_progress',
  'crashed',
  'engine_missing',
  'model_invalid',
  'cancelled',
];

/** A whole toggle or hold dictation up to stop, so random runs reach transcribing and delivering often. */
const speak = fc.integer({ min: 1, max: 8 }).map((n) =>
  cmd(`speak(${n * 100}ms)`, async (w) => {
    w.h.m.dictateDown();
    await settle();
    w.h.recorder.feed(frame(n * 100));
    w.h.clock.advance(n * 100);
    if (w.h.settings.shortcut.mode === 'hold') w.h.m.dictateUp();
    else w.h.m.dictateDown();
  }),
);

const commands = [
  speak,
  speak,
  speak,
  fc.constant(cmd('settle', () => settle())),
  fc.constant(cmd('dictateDown', (w) => w.h.m.dictateDown())),
  fc.constant(cmd('dictateUp', (w) => w.h.m.dictateUp())),
  fc.constant(cmd('Esc', (w) => void w.h.platform.control.press('cancel'))),
  fc.constant(cmd('suspend', (w) => w.h.m.suspend())),
  fc.constant(cmd('lock', (w) => w.h.m.lock())),
  fc.constant(cmd('micLost', (w) => w.h.recorder.loseMic())),
  fc.integer({ min: 1, max: 6 }).map((n) => cmd(`frame(${n * 100}ms)`, (w) => w.h.recorder.feed(frame(n * 100)))),
  fc
    .constantFrom(10, 100, 249, 250, 300, 2000, 30_000, 570_000)
    .map((ms) => cmd(`advance(${ms})`, (w) => w.h.clock.advance(ms))),
  fc.constant(cmd('settle', () => settle())),
  fc.constant(cmd('holdTranscriber', (w) => w.t.hold())),
  fc.constant(cmd('releaseTranscriber', (w) => w.t.release())),
  fc.constant(cmd('holdDeliver', (w) => w.h.holdDeliver())),
  fc.constant(cmd('releaseDeliver', (w) => w.h.releaseDeliver())),
  fc.constantFrom(...OUTCOMES).map((o) => cmd(`outcome(${o})`, (w) => void (w.t.outcome = o))),
  fc.constantFrom('toggle', 'hold').map((mode) =>
    cmd(`mode(${mode})`, (w) => {
      w.h.settings = { ...w.h.settings, shortcut: { ...w.h.settings.shortcut, mode } };
    }),
  ),
  fc.constantFrom('clipboard', 'copyOnly').map((method) =>
    cmd(`paste(${method})`, (w) => {
      w.h.settings = { ...w.h.settings, paste: { ...w.h.settings.paste, method } };
    }),
  ),
  fc.boolean().map((b) => cmd(`clipboardBusy(${b})`, (w) => void (w.h.platform.control.clipboardBusy = b))),
  fc.boolean().map((b) => cmd(`hasModel(${b})`, (w) => void (w.h.hasModel = b))),
  fc.constantFrom('ok', 'fallback', 'mic_denied', 'mic_unavailable').map((r) =>
    cmd(`startResult(${r})`, (w) => {
      w.h.recorder.startResult =
        r === 'ok' || r === 'fallback'
          ? { ok: true, value: { usedFallback: r === 'fallback', fallbackLabel: null } }
          : { ok: false, error: r };
    }),
  ),
  fc
    .boolean()
    .map((b) =>
      cmd(`foreground(${b ? 'same' : 'other'})`, (w) =>
        w.h.platform.control.setForeground({ handle: b ? 'fake-window-1' : 'other', elevated: false }),
      ),
    ),
];

describe('§4.1 invariants (fast-check, model-based)', () => {
  it('hold for every sequence of inputs', async () => {
    await fc.assert(
      fc.asyncProperty(fc.commands(commands, { maxCommands: 80 }), async (cmds) => {
        const w = newWorld();
        await fc.asyncModelRun(() => ({ model: {}, real: w }), cmds);
        // Let everything finish, then check once more.
        w.t.release();
        w.h.releaseDeliver();
        await settle();
        checkAll(w);
        expect(w.violations).toEqual([]);
        w.h.m.dispose();
      }),
      { numRuns: 300 },
    );
  });

  it('reach every state and every outcome (the generator is not vacuous)', async () => {
    const seen = new Set<string>();
    await fc.assert(
      fc.asyncProperty(fc.commands(commands, { maxCommands: 80 }), async (cmds) => {
        const w = newWorld();
        await fc.asyncModelRun(() => ({ model: {}, real: w }), cmds);
        w.t.release();
        w.h.releaseDeliver();
        await settle();
        for (const e of w.h.effects) {
          if (e.type === 'state') seen.add(e.state);
          if (e.type === 'message') seen.add(e.code);
        }
      }),
      { numRuns: 300, seed: 6 },
    );
    for (const x of ['recording', 'transcribing', 'delivering', 'done', 'copied', 'cancelled', 'no_speech', 'busy'])
      expect(seen).toContain(x);
  });
});
