// SPEC §4.1: one test per row of the dictation table, then the "everything else is ignored" rule and stale
// dictationId cases. Driven by the S3 fakes and a FakeClock (test-support/harness.ts).
import { describe, expect, it } from 'vitest';
import type { EngineError } from '../contracts/engine';
import { DICTATION_TIMING } from '../settings/defaults';
import { ENGINE_ERROR_MESSAGE } from './machine';
import { dictate, flush, frame, recording, setup, type Harness } from './test-support/harness';

const holdSetup = () => setup((s) => (s.shortcut.mode = 'hold'));
const escRegistered = (h: Harness) => h.platform.control.registered().has('cancel');
const recorderCalls = (h: Harness) => h.recorder.calls.map((c) => c.method);

/** recording → transcribing with finish() held, so the test can act while transcribing. */
async function transcribing(h: Harness): Promise<void> {
  h.transcriber.hold();
  await recording(h, 1000);
  h.clock.advance(1000);
  h.m.dictateDown();
  await flush();
  expect(h.m.state()).toBe('transcribing');
}

/** transcribing → delivering with deliver() held. */
async function delivering(h: Harness): Promise<void> {
  h.holdDeliver();
  await dictate(h);
  expect(h.m.state()).toBe('delivering');
}

describe('§4.1 table: idle', () => {
  it('dictate down, no model installed: stays idle, model_missing, opens Settings › Models', () => {
    const h = setup();
    h.hasModel = false;
    h.m.dictateDown();
    expect(h.m.state()).toBe('idle');
    expect(h.take()).toEqual([
      { type: 'message', code: 'model_missing', showMs: DICTATION_TIMING.errorShowMs },
      { type: 'openSettings', page: 'models' },
    ]);
    expect(h.recorder.calls).toEqual([]);
    expect(h.transcriber.calls).toEqual([]);
    expect(escRegistered(h)).toBe(false);
  });

  it('dictate down: recording, new dictationId, transcriber.begin, recorder.start, Esc, 2 s first-frame timer', () => {
    const h = setup((s) => {
      s.speech.language = 'nl';
      s.audio.deviceId = 'mic-7';
    });
    h.m.dictateDown();
    // Synchronous, before any await.
    expect(h.m.state()).toBe('recording');
    expect(h.m.dictationId()).toBe('d1');
    expect(h.effects[0]).toEqual({ type: 'state', state: 'recording', dictationId: 'd1' });
    expect(h.transcriber.dictationId).toBe('d1');
    expect(h.transcriber.options).toEqual({ language: 'nl', quality: 'fast', live: true });
    expect(h.recorder.calls[0]).toEqual({ method: 'start', dictationId: 'd1', device: { id: 'mic-7', label: null } });
    expect(escRegistered(h)).toBe(true);
    expect(h.clock.pending()).toBe(1); // the first-frame timer; no length cap (D34)
  });
});

describe('§4.1 table: recording', () => {
  it('firstFrame: start cue and "Recording 0:00" with the language badge', async () => {
    const h = setup((s) => (s.speech.language = 'auto'));
    h.m.dictateDown();
    await flush();
    h.take();
    h.clock.advance(80);
    h.recorder.feed(frame());
    expect(h.m.state()).toBe('recording');
    expect(h.take()).toEqual([
      { type: 'cue', cue: 'start' },
      { type: 'recording', language: 'auto', startedAt: 1_000_000 },
    ]);
    expect(h.logger.events('recording_first_frame')[0]?.fields).toEqual({ dictationId: 'd1', ms: 80 });
  });

  it('first-frame timer, no frame yet: recorder.cancel, mic_not_responding, idle', async () => {
    const h = setup();
    h.m.dictateDown();
    await flush();
    h.clock.advance(DICTATION_TIMING.firstFrameTimeoutMs - 1);
    expect(h.m.state()).toBe('recording');
    h.clock.advance(1);
    expect(h.m.state()).toBe('idle');
    expect(recorderCalls(h)).toEqual(['start', 'cancel']);
    expect(h.transcriber.calls).toContain('abort');
    expect(h.messages()).toEqual(['mic_not_responding']);
    expect(escRegistered(h)).toBe(false);
    expect(h.clock.pending()).toBe(0);
  });

  it('a first frame in time cancels the first-frame timer', async () => {
    const h = setup();
    await recording(h);
    h.clock.advance(DICTATION_TIMING.firstFrameTimeoutMs * 2);
    expect(h.m.state()).toBe('recording');
    expect(h.messages()).toEqual([]);
  });

  it.each(['mic_denied', 'mic_unavailable'] as const)(
    'recorder start error %s: idle with that message',
    async (error) => {
      const h = setup();
      h.recorder.startResult = { ok: false, error };
      h.m.dictateDown();
      expect(h.m.state()).toBe('recording');
      await flush();
      expect(h.m.state()).toBe('idle');
      expect(h.messages()).toEqual([error]);
      expect(h.transcriber.calls).toEqual(['begin', 'abort']);
      expect(escRegistered(h)).toBe(false);
      expect(h.clock.pending()).toBe(0);
      expect(h.logger.errors()).toEqual([error]);
    },
  );

  it('recorder start throws: treated as mic_unavailable', async () => {
    const h = setup();
    h.recorder.start = () => Promise.reject(new Error('boom'));
    h.m.dictateDown();
    await flush();
    expect(h.m.state()).toBe('idle');
    expect(h.messages()).toEqual(['mic_unavailable']);
  });

  it('recorder started with usedFallback: notice mic_fallback naming the stored device', async () => {
    const h = setup((s) => (s.audio.deviceLabel = 'USB headset'));
    h.recorder.startResult = { ok: true, value: { usedFallback: true, fallbackLabel: 'Realtek' } };
    h.m.dictateDown();
    await flush();
    expect(h.m.state()).toBe('recording');
    expect(h.take()).toContainEqual({
      type: 'message',
      code: 'mic_fallback',
      showMs: DICTATION_TIMING.errorShowMs,
      params: { name: 'USB headset' },
    });
    expect(h.logger.events('recording_started')[0]?.fields).toEqual({ dictationId: 'd1', fallback: true });
    // The device label never reaches the log (rule §2.1).
    expect(h.logger.text()).not.toContain('USB headset');
  });

  it('dictate up (hold), held < tap threshold: recorder.cancel, hint tap_hint (2 s), idle', async () => {
    const h = holdSetup();
    await recording(h);
    h.clock.advance(h.settings.shortcut.tapThresholdMs - 1);
    h.m.dictateUp();
    expect(h.m.state()).toBe('idle');
    expect(recorderCalls(h)).toEqual(['start', 'cancel']);
    expect(h.take()).toContainEqual({ type: 'message', code: 'tap_hint', showMs: 2000 });
    expect(h.transcriber.calls).not.toContain('finish');
  });

  it('dictate up (hold), otherwise: stop → transcribing', async () => {
    const h = holdSetup();
    await recording(h, 500);
    h.clock.advance(h.settings.shortcut.tapThresholdMs);
    h.take();
    h.m.dictateUp();
    expect(h.m.state()).toBe('transcribing');
    expect(h.take()).toEqual([
      { type: 'state', state: 'transcribing', dictationId: 'd1' },
      { type: 'cue', cue: 'stop' },
      { type: 'writing', progress: null },
    ]);
    expect(recorderCalls(h)).toEqual(['start', 'stop']);
    await flush();
    expect(h.platform.control.pasted).toEqual([{ text: 'Hello from the fake.', method: 'clipboard' }]);
  });

  it('dictate down (toggle) < 250 ms since start: ignored (key bounce)', async () => {
    const h = setup();
    await recording(h);
    h.clock.advance(DICTATION_TIMING.bounceMs - 1);
    h.m.dictateDown();
    expect(h.m.state()).toBe('recording');
    expect(recorderCalls(h)).toEqual(['start']);
  });

  it('dictate down (toggle), otherwise: stop → transcribing', async () => {
    const h = setup();
    await recording(h);
    h.clock.advance(DICTATION_TIMING.bounceMs);
    h.m.dictateDown();
    expect(h.m.state()).toBe('transcribing');
    expect(recorderCalls(h)).toEqual(['start', 'stop']);
  });

  it('dictate up (toggle) and dictate down (hold): ignored', async () => {
    const t = setup();
    await recording(t);
    t.clock.advance(1000);
    t.m.dictateUp();
    expect(t.m.state()).toBe('recording');
    expect(t.take()).toContainEqual({ type: 'ignored', state: 'recording', event: 'dictateUp', stale: false });

    const h = holdSetup();
    await recording(h);
    h.clock.advance(1000);
    h.m.dictateDown();
    expect(h.m.state()).toBe('recording');
    expect(h.take()).toContainEqual({ type: 'ignored', state: 'recording', event: 'dictateDown', stale: false });
  });

  // §4.1 "No length limit" (D34): silence stop after 3 minutes without speech, read every 5 s from the first frame.
  describe('silence stop', () => {
    const MIN = 60_000;

    it('stops at 3:00 without speech, not at 2:59: transcribing, notice silence_stop, the text is delivered', async () => {
      const h = setup();
      h.transcriber.hold();
      await recording(h); // the first frame at 1_000_000
      h.clock.advance(3 * MIN - 1000);
      expect(h.m.state()).toBe('recording');
      expect(h.messages()).toEqual([]);
      h.take();
      h.clock.advance(1000);
      expect(h.m.state()).toBe('transcribing');
      expect(h.take()).toEqual([
        { type: 'state', state: 'transcribing', dictationId: 'd1' },
        { type: 'cue', cue: 'stop' },
        { type: 'writing', progress: null },
        { type: 'message', code: 'silence_stop', showMs: DICTATION_TIMING.errorShowMs },
      ]);
      expect(recorderCalls(h)).toEqual(['start', 'stop']);
      h.transcriber.release();
      await flush();
      expect(h.platform.control.pasted).toEqual([{ text: 'Hello from the fake.', method: 'clipboard' }]);
      expect(h.logger.events('recording_stopped')[0]?.fields).toMatchObject({ reason: 'silence' });
      expect(h.clock.pending()).toBe(0);
    });

    it('counts from the last speech: speech at 2:59 restarts the count', async () => {
      const h = setup();
      await recording(h);
      const firstFrame = h.clock.now();
      h.clock.advance(3 * MIN - 1000);
      h.transcriber.speechAt = h.clock.now(); // heard at 2:59
      h.clock.advance(1000);
      expect(h.m.state()).toBe('recording');
      h.clock.advance(3 * MIN - 1000 - 1); // 5:59 − 1 ms: still not 3 minutes since 2:59
      expect(h.m.state()).toBe('recording');
      // The next check (every 5 s from the first frame) after 2:59 + 3:00 stops it.
      h.clock.advance(5000);
      expect(h.m.state()).not.toBe('recording');
      expect(h.clock.now() - firstFrame).toBeLessThanOrEqual(6 * MIN - 1000 + DICTATION_TIMING.silenceCheckMs);
      expect(h.messages()).toEqual(['silence_stop']);
    });

    it('60 minutes of steady speech never stops; the dictation ends only when the user stops it', async () => {
      const h = setup();
      h.transcriber.hold();
      await recording(h);
      for (let t = 0; t < 60 * MIN; t += 1000) {
        h.transcriber.speechAt = h.clock.now();
        h.clock.advance(1000);
      }
      expect(h.m.state()).toBe('recording');
      expect(h.messages()).toEqual([]);
      // One pending silence check, never a pile of them.
      expect(h.clock.pending()).toBe(1);
      h.m.dictateDown();
      expect(h.m.state()).toBe('transcribing');
      expect(h.logger.events('recording_stopped')).toEqual([]); // logged once stop() resolves
      h.transcriber.release();
      await flush();
      expect(h.logger.events('recording_stopped')[0]?.fields).toMatchObject({ reason: 'user' });
    });

    it('speech heard before the first frame (never, but the clock says so) does not shorten the count', async () => {
      const h = setup();
      await recording(h);
      h.transcriber.speechAt = h.clock.now() - 10 * MIN;
      h.clock.advance(3 * MIN - 1000);
      expect(h.m.state()).toBe('recording');
    });

    it('hold mode: the next dictate up is ignored, only that one', async () => {
      const h = holdSetup();
      h.transcriber.hold();
      await recording(h);
      h.clock.advance(3 * MIN);
      expect(h.m.state()).toBe('transcribing');
      h.transcriber.release();
      await flush();
      expect(h.m.state()).toBe('idle');
      // The user lets go of the key only now: that release belongs to the stopped dictation.
      h.take();
      h.m.dictateUp();
      expect(h.take()).toEqual([{ type: 'ignored', state: 'idle', event: 'dictateUp', stale: false }]);
      await recording(h);
      h.clock.advance(1000);
      h.m.dictateUp();
      expect(h.m.state()).toBe('transcribing');
    });

    it('no silence check before the first frame, and none left after Esc', async () => {
      const h = setup();
      h.m.dictateDown();
      await flush();
      expect(h.clock.pending()).toBe(1); // the first-frame timer only
      h.recorder.feed(frame());
      expect(h.clock.pending()).toBe(1); // the silence check only
      h.esc();
      expect(h.clock.pending()).toBe(0);
    });

    it('a silence check of an older dictation is ignored as stale', async () => {
      const h = setup();
      await recording(h);
      let check: (() => void) | null = null;
      const real = h.clock.setTimeout.bind(h.clock);
      h.clock.setTimeout = (fn, ms) => {
        check = fn;
        return real(fn, ms);
      };
      h.clock.advance(DICTATION_TIMING.silenceCheckMs); // the next check is scheduled, captured
      h.esc();
      h.take();
      check!();
      expect(h.take()).toEqual([{ type: 'ignored', state: 'idle', event: 'silenceCheck', stale: true }]);
    });
  });

  it('Esc: recorder.cancel, message cancelled, idle', async () => {
    const h = setup();
    await recording(h);
    expect(h.esc()).toBe(true);
    expect(h.m.state()).toBe('idle');
    expect(recorderCalls(h)).toEqual(['start', 'cancel']);
    expect(h.transcriber.calls).toContain('abort');
    expect(h.messages()).toEqual(['cancelled']);
    expect(escRegistered(h)).toBe(false);
  });

  it('mic lost, ≥ tap threshold recorded: stop → transcribing, notice mic_lost, writes what was recorded', async () => {
    const h = setup();
    await recording(h, h.settings.shortcut.tapThresholdMs);
    h.recorder.loseMic();
    expect(h.m.state()).toBe('transcribing');
    expect(h.messages()).toEqual(['mic_lost']);
    expect(recorderCalls(h)).toEqual(['start', 'stop']);
    await flush();
    expect(h.platform.control.pasted).toHaveLength(1);
    expect(h.logger.events('recording_stopped')[0]?.fields).toMatchObject({ reason: 'mic_lost', durationMs: 300 });
  });

  it('mic lost, less recorded: recorder.cancel, mic_lost, idle', async () => {
    const h = setup();
    await recording(h, h.settings.shortcut.tapThresholdMs - 100);
    h.recorder.loseMic();
    expect(h.m.state()).toBe('idle');
    expect(recorderCalls(h)).toEqual(['start', 'cancel']);
    expect(h.messages()).toEqual(['mic_lost']);
  });

  it('suspend: recorder.cancel, idle', async () => {
    const h = setup();
    await recording(h);
    h.m.suspend();
    expect(h.m.state()).toBe('idle');
    expect(recorderCalls(h)).toEqual(['start', 'cancel']);
    expect(h.transcriber.calls).toContain('abort');
    expect(h.messages()).toEqual([]);
    expect(escRegistered(h)).toBe(false);
  });

  it('lock (D34): stop → transcribing, then delivered with copyOnly even though the session is unlocked again', async () => {
    const h = setup();
    h.transcriber.hold();
    await recording(h, 2 * 60_000);
    h.clock.advance(2 * 60_000);
    h.platform.control.setLocked(true);
    h.m.lock();
    expect(h.m.state()).toBe('transcribing');
    expect(recorderCalls(h)).toEqual(['start', 'stop']);
    expect(escRegistered(h)).toBe(true);
    h.platform.control.setLocked(false); // unlocked before the text is ready
    h.transcriber.release();
    await flush();
    expect(h.m.state()).toBe('idle');
    expect(h.platform.control.pasted).toEqual([]);
    expect(h.platform.control.clipboardWrites.map((w) => w.reason)).toEqual(['copy']);
    expect(h.messages()).toEqual(['copied']);
    expect(h.history.map((e) => e.outcome)).toEqual(['copied']);
    expect(h.m.lastDictation()).toBe('Hello from the fake.');
    expect(h.logger.events('recording_stopped')[0]?.fields).toMatchObject({ reason: 'lock' });
    expect(h.logger.events('delivery')[0]?.fields).toMatchObject({ method: 'copyOnly', result: 'error' });
  });

  it('lock (hold mode): the next dictate up is ignored; the next dictation pastes again', async () => {
    const h = holdSetup();
    await recording(h, 1000);
    h.clock.advance(1000);
    h.m.lock();
    await flush();
    expect(h.m.state()).toBe('idle');
    h.take();
    h.m.dictateUp();
    expect(h.take()).toEqual([{ type: 'ignored', state: 'idle', event: 'dictateUp', stale: false }]);
    await recording(h, 1000);
    h.clock.advance(1000);
    h.m.dictateUp();
    await flush();
    expect(h.platform.control.pasted).toHaveLength(1);
  });

  it('every frame goes to transcriber.push while recording', async () => {
    const h = setup();
    await recording(h);
    h.recorder.feed(frame(100));
    h.recorder.feed(frame(100));
    expect(h.transcriber.pushedSamples).toBe(3 * 1600);
  });
});

describe('§4.1 table: transcribing', () => {
  it('dictate down: overlay busy, no cue', async () => {
    const h = setup();
    await transcribing(h);
    h.take();
    h.m.dictateDown();
    expect(h.m.state()).toBe('transcribing');
    expect(h.take()).toEqual([{ type: 'message', code: 'busy', showMs: DICTATION_TIMING.hintShowMs }]);
  });

  it('stop returned no_audio: no_speech, engine not started, idle', async () => {
    const h = setup();
    h.m.dictateDown();
    await flush();
    h.clock.advance(1000); // no frame fed, but the first-frame timer is not the subject here
    expect(h.m.state()).toBe('recording');
    h.m.dictateDown();
    await flush();
    expect(h.m.state()).toBe('idle');
    expect(h.messages()).toEqual(['no_speech']);
    expect(h.transcriber.calls).not.toContain('finish');
    expect(h.transcriber.calls).toContain('abort');
    expect(escRegistered(h)).toBe(false);
  });

  it('recorder.stop throws: treated as no_audio', async () => {
    const h = setup();
    h.recorder.stop = () => Promise.reject(new Error('boom'));
    await dictate(h);
    expect(h.m.state()).toBe('idle');
    expect(h.messages()).toEqual(['no_speech']);
  });

  it('pre-check found silence (finish → no_speech): no_speech, idle', async () => {
    const h = setup();
    h.transcriber.setResult('no_speech');
    await dictate(h);
    expect(h.m.state()).toBe('idle');
    expect(h.messages()).toEqual(['no_speech']);
    expect(h.platform.control.pasted).toEqual([]);
  });

  it.each(['escape', 'suspend'] as const)('%s: abort engine, cancelled, idle', async (event) => {
    const h = setup();
    await transcribing(h);
    if (event === 'escape') expect(h.esc()).toBe(true);
    else h.m.suspend();
    expect(h.m.state()).toBe('idle');
    expect(h.transcriber.calls).toContain('abort');
    expect(h.messages()).toEqual(['cancelled']);
    expect(escRegistered(h)).toBe(false);
    await flush();
    expect(h.m.state()).toBe('idle');
    expect(h.platform.control.pasted).toEqual([]);
    expect(h.platform.control.clipboardWrites).toEqual([]);
  });

  it('text ready, non-empty: delivering, Esc unregistered', async () => {
    const h = setup();
    await delivering(h);
    expect(escRegistered(h)).toBe(false);
    expect(h.states()).toEqual(['recording', 'transcribing', 'delivering']);
  });

  it('text ready, empty: no_speech, idle', async () => {
    const h = setup();
    h.transcriber.setResult('   ');
    await dictate(h);
    expect(h.m.state()).toBe('idle');
    expect(h.messages()).toEqual(['no_speech']);
    expect(h.platform.control.pasted).toEqual([]);
    expect(h.history).toEqual([]);
  });

  const engineErrors = Object.entries(ENGINE_ERROR_MESSAGE) as [Exclude<EngineError, 'cancelled'>, string][];
  it.each(engineErrors)('engine error %s: message %s, idle', async (error, code) => {
    const h = setup();
    h.transcriber.setResult(error);
    await dictate(h);
    expect(h.m.state()).toBe('idle');
    expect(h.messages()).toEqual([code]);
    expect(h.logger.errors()).toEqual([error]);
    expect(escRegistered(h)).toBe(false);
  });

  it('the §4.1 engine error mapping', () => {
    expect(ENGINE_ERROR_MESSAGE).toEqual({
      timeout: 'transcribe_timeout',
      no_progress: 'transcribe_timeout',
      engine_missing: 'engine_failed',
      model_invalid: 'engine_failed',
      crashed: 'transcribe_failed',
      path_unsupported: 'whisper_path_unsupported',
    });
  });

  it('finish throws: treated as crashed', async () => {
    const h = setup();
    h.transcriber.finish = () => Promise.reject(new Error('boom'));
    await dictate(h);
    expect(h.messages()).toEqual(['transcribe_failed']);
  });

  it('a cancelled result that is not ours to ignore (no Esc): cancelled, idle', async () => {
    const h = setup();
    h.transcriber.setResult('cancelled');
    await dictate(h);
    expect(h.m.state()).toBe('idle');
    expect(h.messages()).toEqual(['cancelled']);
  });

  it('progress shows as "Writing…" with a fraction', async () => {
    const h = setup();
    await dictate(h);
    expect(h.effects).toContainEqual({ type: 'writing', progress: 1 });
  });

  it('text ready, cutShort: delivered as usual, then transcribe_partial after the delivery message', async () => {
    const h = setup();
    h.transcriber.setResult('First two segments.', 'timeout');
    await dictate(h);
    expect(h.m.state()).toBe('idle');
    expect(h.platform.control.pasted).toEqual([{ text: 'First two segments.', method: 'clipboard' }]);
    expect(h.history.map((e) => e.text)).toEqual(['First two segments.']);
    expect(h.messages()).toEqual(['done']);
    expect(h.logger.errors()).toEqual(['timeout']);
    h.clock.advance(DICTATION_TIMING.doneShowMs - 1);
    expect(h.messages()).toEqual(['done']);
    h.clock.advance(1);
    expect(h.messages()).toEqual(['done', 'transcribe_partial']);
    expect(h.effects.at(-1)).toEqual({
      type: 'message',
      code: 'transcribe_partial',
      showMs: DICTATION_TIMING.errorShowMs,
    });
  });

  it('cutShort after a copy: transcribe_partial waits for the copied message (6 s)', async () => {
    const h = setup((s) => (s.paste.method = 'copyOnly'));
    h.transcriber.setResult('First part.', 'crashed');
    await dictate(h);
    h.clock.advance(DICTATION_TIMING.copiedShowMs - 1);
    expect(h.messages()).toEqual(['copied']);
    h.clock.advance(1);
    expect(h.messages()).toEqual(['copied', 'transcribe_partial']);
  });

  it('cutShort: a dictation started before the notice is due drops it', async () => {
    const h = setup();
    h.transcriber.setResult('First part.', 'no_progress');
    await dictate(h);
    h.transcriber.setResult('Next.');
    h.m.dictateDown();
    h.clock.advance(DICTATION_TIMING.doneShowMs * 10);
    expect(h.messages()).not.toContain('transcribe_partial');
  });

  it('lock does not cancel: delivery finds the session locked and copies instead', async () => {
    const h = setup();
    await transcribing(h);
    h.platform.control.setLocked(true);
    h.m.lock();
    expect(h.m.state()).toBe('transcribing');
    h.transcriber.release();
    await flush();
    expect(h.m.state()).toBe('idle');
    expect(h.platform.control.pasted).toEqual([]);
    expect(h.messages()).toEqual(['copied']);
    expect(h.logger.events('delivery')[0]?.fields).toMatchObject({ error: 'session_locked' });
  });

  it('the paste target is the window in front at stop, not at delivery (D4)', async () => {
    const h = setup();
    await transcribing(h);
    h.platform.control.setForeground({ handle: 'other-window', elevated: false });
    h.transcriber.release();
    await flush();
    expect(h.platform.control.pasted).toEqual([]);
    expect(h.logger.events('delivery')[0]?.fields).toMatchObject({ error: 'target_changed' });
    expect(h.messages()).toEqual(['copied']);
  });

  it('foregroundTarget throws: no target, so the text is copied', async () => {
    const h = setup();
    h.platform.focus.foregroundTarget = () => Promise.reject(new Error('boom'));
    await dictate(h);
    expect(h.logger.events('delivery')[0]?.fields).toMatchObject({ error: 'no_target' });
    expect(h.messages()).toEqual(['copied']);
  });
});

describe('§4.1 table: delivering', () => {
  it('deliver ok: overlay done 1.5 s, history add, keep as last dictation, idle', async () => {
    const h = setup((s) => (s.speech.model = 'small-q5'));
    h.transcriber.setResult('Hallo daar.');
    await dictate(h, 1000);
    expect(h.m.state()).toBe('idle');
    expect(h.take().slice(-2)).toEqual([
      { type: 'state', state: 'idle', dictationId: null },
      { type: 'message', code: 'done', showMs: 1500 },
    ]);
    expect(h.platform.control.pasted).toEqual([{ text: 'Hallo daar.', method: 'clipboard' }]);
    expect(h.history).toEqual([
      {
        id: 'd1',
        time: 1_001_000,
        text: 'Hallo daar.',
        durationMs: 1000,
        language: 'en',
        model: 'small-q5',
        outcome: 'pasted',
      },
    ]);
    expect(h.m.lastDictation()).toBe('Hallo daar.');
    expect(h.logger.events('delivery')[0]?.fields).toEqual({
      dictationId: 'd1',
      method: 'clipboard',
      result: 'pasted',
      error: null,
    });
  });

  it('deliver error, copy ok: overlay copied 6 s, history add (copied), keep as last dictation', async () => {
    const h = setup((s) => (s.paste.method = 'copyOnly'));
    await dictate(h);
    expect(h.m.state()).toBe('idle');
    expect(h.take()).toContainEqual({ type: 'message', code: 'copied', showMs: 6000 });
    expect(h.platform.control.clipboardWrites.map((w) => w.reason)).toEqual(['copy']);
    expect(h.history.map((e) => e.outcome)).toEqual(['copied']);
    expect(h.m.lastDictation()).toBe('Hello from the fake.');
  });

  it('deliver error, copy fails: copy_failed, history add, keep as last dictation', async () => {
    const h = setup((s) => (s.paste.method = 'copyOnly'));
    h.platform.control.clipboardBusy = true;
    await dictate(h);
    expect(h.m.state()).toBe('idle');
    expect(h.messages()).toEqual(['copy_failed']);
    expect(h.history).toHaveLength(1);
    expect(h.m.lastDictation()).toBe('Hello from the fake.');
    expect(h.logger.errors()).toEqual(['copy_failed']);
  });

  it('deliver or copy throwing (they never should) still ends in idle with copy_failed', async () => {
    const h = setup();
    h.platform.paste.deliver = () => Promise.reject(new Error('boom'));
    h.platform.paste.copy = () => Promise.reject(new Error('boom'));
    await dictate(h);
    expect(h.m.state()).toBe('idle');
    expect(h.messages()).toEqual(['copy_failed']);
  });

  it('a history store that throws (it never should) is logged as internal, delivery still done', async () => {
    const h = setup();
    h.history.push = () => {
      throw new Error('boom'); // inside the async history.add, so add() rejects
    };
    await dictate(h);
    expect(h.m.state()).toBe('idle');
    expect(h.messages()).toEqual(['done']);
    expect(h.logger.errors()).toEqual(['internal']);
  });

  it('dictate down: overlay busy', async () => {
    const h = setup();
    await delivering(h);
    h.take();
    h.m.dictateDown();
    expect(h.m.state()).toBe('delivering');
    expect(h.take()).toEqual([{ type: 'message', code: 'busy', showMs: DICTATION_TIMING.hintShowMs }]);
    h.releaseDeliver();
    await flush();
    expect(h.m.state()).toBe('idle');
    expect(h.platform.control.pasted).toHaveLength(1);
  });

  it('a failed history write is logged by code only', async () => {
    const h = setup();
    h.historyResult = { ok: false, error: 'disk_full' };
    await dictate(h);
    expect(h.logger.errors()).toEqual(['disk_full']);
    h.historyResult = { ok: false, error: 'io' };
    await dictate(h);
    expect(h.logger.errors()).toEqual(['disk_full', 'internal']);
  });
});

describe('§4.1 everything else is ignored', () => {
  it.each([
    ['idle', 'dictateUp'],
    ['idle', 'escape'],
    ['idle', 'suspend'],
    ['idle', 'lock'],
  ] as const)('%s + %s', (_state, event) => {
    const h = setup();
    h.m[event]();
    expect(h.m.state()).toBe('idle');
    expect(h.take()).toEqual([{ type: 'ignored', state: 'idle', event, stale: false }]);
    expect(h.recorder.calls).toEqual([]);
  });

  it.each(['dictateUp', 'lock'] as const)('transcribing + %s', async (event) => {
    const h = setup();
    await transcribing(h);
    h.take();
    h.m[event]();
    expect(h.m.state()).toBe('transcribing');
    expect(h.take()).toEqual([{ type: 'ignored', state: 'transcribing', event, stale: false }]);
  });

  it.each(['dictateUp', 'escape', 'suspend', 'lock'] as const)('delivering + %s', async (event) => {
    const h = setup();
    await delivering(h);
    h.take();
    h.m[event]();
    expect(h.m.state()).toBe('delivering');
    expect(h.take()).toEqual([{ type: 'ignored', state: 'delivering', event, stale: false }]);
    h.releaseDeliver();
    await flush();
    expect(h.platform.control.pasted).toHaveLength(1); // suspend during delivering does not interrupt it
  });

  it('frames outside recording do not reach the transcriber', async () => {
    const h = setup();
    await transcribing(h);
    const pushes = h.transcriber.calls.filter((c) => c === 'push').length;
    // A real recorder may still deliver one frame after stop.
    const listeners = h.recorder as unknown as { listeners: { frames: Set<(s: Int16Array) => void> } };
    for (const cb of listeners.listeners.frames) cb(frame());
    expect(h.transcriber.calls.filter((c) => c === 'push').length).toBe(pushes);
  });
});

describe('§4.1 stale dictationId', () => {
  /** Calls the recorder's registered listeners directly, as a real recorder could after a cancel. */
  function emitRecorder(h: Harness, event: 'firstFrame' | 'lost'): void {
    const r = h.recorder as unknown as { listeners: Record<'firstFrame' | 'lost', Set<() => void>> };
    for (const cb of r.listeners[event]) cb();
  }

  it('a cancelled result from the engine after Esc is ignored', async () => {
    const h = setup();
    await transcribing(h);
    h.esc();
    h.take();
    await flush(); // finish() now resolves with `cancelled`
    expect(h.take()).toEqual([{ type: 'ignored', state: 'idle', event: 'transcriberFinished', stale: true }]);
    expect(h.messages()).toEqual(['cancelled']); // shown once, by Esc
    expect(h.logger.errors()).toEqual([]);
  });

  it('a late firstFrame after cancel is ignored', async () => {
    const h = setup();
    h.m.dictateDown();
    await flush();
    h.esc();
    h.take();
    emitRecorder(h, 'firstFrame');
    expect(h.take()).toEqual([{ type: 'ignored', state: 'idle', event: 'firstFrame', stale: true }]);
  });

  it('a second firstFrame in the same recording is ignored', async () => {
    const h = setup();
    await recording(h);
    h.take();
    emitRecorder(h, 'firstFrame');
    expect(h.take()).toEqual([{ type: 'ignored', state: 'recording', event: 'firstFrame', stale: false }]);
  });

  it('a late mic lost after cancel is ignored', async () => {
    const h = setup();
    await recording(h);
    h.esc();
    h.take();
    emitRecorder(h, 'lost');
    expect(h.take()).toEqual([{ type: 'ignored', state: 'idle', event: 'micLost', stale: true }]);
  });

  it('dictate up while transcribing or delivering is ignored', async () => {
    const h = holdSetup();
    h.transcriber.hold();
    h.holdDeliver();
    await recording(h, 1000);
    h.clock.advance(1000);
    h.m.dictateUp();
    expect(h.m.state()).toBe('transcribing');
    h.m.dictateUp();
    expect(h.m.state()).toBe('transcribing');
    h.transcriber.release();
    await flush();
    expect(h.m.state()).toBe('delivering');
    h.m.dictateUp();
    expect(h.m.state()).toBe('delivering');
  });

  it('a recorder start that resolves after Esc is ignored and the microphone is closed again', async () => {
    const h = setup();
    let resolveStart: (v: Awaited<ReturnType<typeof h.recorder.start>>) => void = () => undefined;
    h.recorder.start = (id, device) => {
      h.recorder.calls.push({ method: 'start', dictationId: id, device });
      return new Promise((r) => (resolveStart = r));
    };
    h.m.dictateDown();
    h.esc();
    expect(h.m.state()).toBe('idle');
    h.take();
    resolveStart({ ok: true, value: { usedFallback: false, fallbackLabel: null } });
    await flush();
    expect(h.take()).toEqual([{ type: 'ignored', state: 'idle', event: 'recorderStarted', stale: true }]);
    expect(recorderCalls(h)).toEqual(['start', 'cancel', 'cancel']);
    expect(h.logger.events('recording_started')).toEqual([]);
  });

  it('a rejecting recorder.cancel on Esc is logged as internal, ends idle, and is not unhandled', async () => {
    const h = setup();
    await recording(h);
    h.recorder.cancel = () => Promise.reject(new Error('cancel failed'));
    expect(h.esc()).toBe(true);
    await flush();
    expect(h.m.state()).toBe('idle');
    expect(h.logger.errors()).toEqual(['internal']);
  });

  it('a rejecting recorder.cancel on a stale start is logged as internal and ends idle', async () => {
    const h = setup();
    let resolveStart: (v: Awaited<ReturnType<typeof h.recorder.start>>) => void = () => undefined;
    h.recorder.start = (id, device) => {
      h.recorder.calls.push({ method: 'start', dictationId: id, device });
      return new Promise((r) => (resolveStart = r));
    };
    h.m.dictateDown();
    h.esc();
    h.recorder.cancel = () => Promise.reject(new Error('cancel failed'));
    resolveStart({ ok: true, value: { usedFallback: false, fallbackLabel: null } });
    await flush();
    expect(h.m.state()).toBe('idle');
    expect(h.logger.errors()).toEqual(['internal']);
  });

  it('a stale recorder start does not close the microphone of a newer recording', async () => {
    const h = setup();
    const pending: ((v: Awaited<ReturnType<typeof h.recorder.start>>) => void)[] = [];
    h.recorder.start = (id, device) => {
      h.recorder.calls.push({ method: 'start', dictationId: id, device });
      return new Promise((r) => pending.push(r));
    };
    h.m.dictateDown();
    h.esc();
    h.m.dictateDown();
    expect(h.m.dictationId()).toBe('d2');
    pending[0]?.({ ok: true, value: { usedFallback: false, fallbackLabel: null } });
    await flush();
    expect(recorderCalls(h)).toEqual(['start', 'cancel', 'start']);
    expect(h.m.state()).toBe('recording');
  });

  it('recorder.stop resolving after Esc is ignored', async () => {
    const h = setup();
    let resolveStop: (v: Awaited<ReturnType<typeof h.recorder.stop>>) => void = () => undefined;
    await recording(h);
    h.recorder.stop = () => new Promise((r) => (resolveStop = r));
    h.clock.advance(1000);
    h.m.dictateDown();
    h.esc();
    h.take();
    resolveStop({ ok: true, value: { durationMs: 1000, peakDbfs: -10 } });
    await flush();
    expect(h.take()).toEqual([{ type: 'ignored', state: 'idle', event: 'recorderStopped', stale: true }]);
    expect(h.transcriber.calls).not.toContain('finish');
  });

  it('progress after Esc is ignored', async () => {
    const h = setup();
    let progress: ((f: number) => void) | undefined;
    h.transcriber.finish = (_signal, onProgress) => {
      progress = onProgress;
      return new Promise(() => undefined);
    };
    await dictate(h);
    h.esc();
    h.take();
    progress?.(0.5);
    expect(h.take()).toEqual([{ type: 'ignored', state: 'idle', event: 'progress', stale: true }]);
  });

  it('a foreground lookup that resolves after Esc is ignored', async () => {
    const h = setup();
    let resolveTarget: (v: null) => void = () => undefined;
    h.platform.focus.foregroundTarget = () => new Promise((r) => (resolveTarget = r));
    await dictate(h);
    expect(h.m.state()).toBe('transcribing'); // waiting for the target
    h.esc();
    h.take();
    resolveTarget(null);
    await flush();
    expect(h.take()).toEqual([{ type: 'ignored', state: 'idle', event: 'targetFound', stale: true }]);
    expect(h.platform.control.clipboardWrites).toEqual([]);
  });

  it('timers of an old dictation never touch a new one', async () => {
    const h = setup();
    await recording(h);
    h.esc();
    await recording(h);
    expect(h.m.dictationId()).toBe('d2');
    h.clock.advance(DICTATION_TIMING.firstFrameTimeoutMs);
    expect(h.m.state()).toBe('recording');
  });
});

describe('§4.1 logging', () => {
  it('logs recording and delivery events with the dictationId, and never the transcript text', async () => {
    const h = setup();
    h.transcriber.setResult('SECRET-MARKER-42');
    await dictate(h, 1000);
    expect(h.logger.events().map((e) => e.name)).toEqual([
      'recording_started',
      'recording_first_frame',
      'recording_stopped',
      'delivery',
    ]);
    expect(h.logger.events('recording_stopped')[0]?.fields).toEqual({
      dictationId: 'd1',
      durationMs: 1000,
      peakDbfs: expect.any(Number),
      reason: 'user',
    });
    expect(h.logger.text()).not.toContain('SECRET-MARKER-42');
  });

  it('logs hotkey_failed when Esc cannot be registered', async () => {
    const h = setup();
    h.platform.control.takenCombos.push({ mods: [], key: 'Escape' });
    h.m.dictateDown();
    expect(h.m.state()).toBe('recording');
    expect(h.logger.events('hotkey_failed')[0]?.fields).toEqual({ id: 'cancel', combo: 'Escape', error: 'in_use' });
    h.m.escape();
    expect(h.m.state()).toBe('idle');
  });

  it('dispose unsubscribes from the recorder', async () => {
    const h = setup();
    h.m.dictateDown();
    await flush();
    h.m.dispose();
    h.recorder.feed(frame());
    expect(h.effects.some((e) => e.type === 'cue')).toBe(false);
  });
});
