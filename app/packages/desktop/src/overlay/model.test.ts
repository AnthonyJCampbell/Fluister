import type { Clock } from '@fluister/core/contracts/ports';
import { describe, expect, it } from 'vitest';
import type { OverlayView } from '../shared/ipc/overlay';
import { createOverlayModel } from './model';

function setup() {
  let now = 1000;
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  const clock: Clock = {
    now: () => now,
    setTimeout(fn, ms) {
      const t = { at: now + ms, fn, live: true };
      timers.push(t);
      return () => {
        t.live = false;
      };
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const t of timers.filter((x) => x.live && x.at <= now)) {
      t.live = false;
      t.fn();
    }
  };
  const seen: OverlayView[] = [];
  const model = createOverlayModel(clock, (v) => seen.push(v));
  return { model, advance, last: () => seen.at(-1)! };
}

const rec: OverlayView = { kind: 'recording', elapsedMs: 0, language: 'nl' };
const writing: OverlayView = { kind: 'writing', percent: null };
const msg = (code: 'done' | 'busy' | 'cap_warning' | 'mic_lost' | 'cancelled'): OverlayView => ({
  kind: 'message',
  code,
});

describe('overlay model', () => {
  it('starts hidden', () => {
    expect(setup().model.current()).toEqual({ kind: 'hidden' });
  });

  it('hides a message after its showMs', () => {
    const { model, advance, last } = setup();
    model.show(msg('done'), 1500);
    advance(1499);
    expect(last()).toEqual(msg('done'));
    advance(1);
    expect(last()).toEqual({ kind: 'hidden' });
  });

  it('keeps a message with no showMs until the next change', () => {
    const { model, advance } = setup();
    model.show(msg('cancelled'));
    advance(60_000);
    expect(model.current()).toEqual(msg('cancelled'));
  });

  it('shows a notice on top of recording and returns to it, with the elapsed time counted on', () => {
    const { model, advance, last } = setup();
    model.show(rec);
    advance(2000);
    model.show({ kind: 'message', code: 'mic_fallback', params: { name: 'USB' } }, 6000);
    expect(last()).toEqual({
      kind: 'recording',
      elapsedMs: 2000,
      language: 'nl',
      notice: { code: 'mic_fallback', params: { name: 'USB' } },
    });
    advance(6000);
    expect(last()).toEqual({ kind: 'recording', elapsedMs: 8000, language: 'nl' });
  });

  it('keeps a notice through progress updates, and drops it when the state changes', () => {
    const { model } = setup();
    model.show(writing);
    model.show(msg('busy'), 2000);
    model.show({ kind: 'writing', percent: 40 });
    expect(model.current()).toEqual({ kind: 'writing', percent: 40, notice: { code: 'busy' } });
    model.show(rec);
    expect(model.current()).toEqual(rec);
  });

  it('keeps a notice that arrives before the first frame, under the recording, until its time is up', () => {
    const { model, advance } = setup();
    model.begin();
    model.show({ kind: 'message', code: 'mic_fallback', params: { name: 'USB' } }, 6000);
    advance(200);
    model.show(rec);
    expect(model.current()).toMatchObject({ kind: 'recording', notice: { code: 'mic_fallback' } });
    advance(5800);
    expect(model.current()).toEqual({ kind: 'recording', elapsedMs: 5800, language: 'nl' });
  });

  it('begin clears what the previous dictation left, so recording starts clean', () => {
    for (const code of ['mic_lost', 'busy'] as const) {
      const { model } = setup();
      model.show(msg(code), 6000);
      model.begin();
      expect(model.current()).toEqual({ kind: 'hidden' });
      model.show(rec);
      expect(model.current()).toEqual(rec);
    }
  });

  it('replaces recording with a message that ends the dictation, and the next dictation replaces an error', () => {
    const { model, advance } = setup();
    model.show(rec);
    model.show(msg('cancelled'), 6000);
    expect(model.current()).toEqual(msg('cancelled'));
    model.show(rec);
    advance(10_000);
    expect(model.current()).toMatchObject({ kind: 'recording' });
  });

  it('idle drops recording and its open-ended notice, but not a message that is on its way out', () => {
    const { model } = setup();
    model.show(rec);
    model.show(msg('cap_warning'), null);
    model.idle();
    expect(model.current()).toEqual({ kind: 'hidden' });
    model.show(msg('done'), 1500);
    model.idle();
    expect(model.current()).toEqual(msg('done'));
  });

  it('a notice after idle behaves like any message', () => {
    const { model, advance } = setup();
    model.show(rec);
    model.idle();
    model.show(msg('mic_lost'), 6000);
    expect(model.current()).toEqual(msg('mic_lost'));
    advance(6000);
    expect(model.current()).toEqual({ kind: 'hidden' });
  });

  it('dispose cancels the timer', () => {
    const { model, advance, last } = setup();
    model.show(msg('done'), 1500);
    model.dispose();
    advance(5000);
    expect(last()).toEqual(msg('done'));
  });
});
