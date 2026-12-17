// SPEC §4.1: the dictation state machine. The state is set synchronously, before any await; every async
// continuation carries its dictationId and is ignored once that dictation is no longer the current one.
// Timers come from the injected Clock. Transcript text goes only to paste, history and lastDictation, never to the
// Logger (rule §2.1).
import type { ErrorCode, MessageCode } from '../contracts/errors';
import type { EngineError } from '../contracts/engine';
import type { HistoryEntry } from '../contracts/history';
import type { Settings } from '../contracts/settings';
import type { ForegroundTarget, PasteError, Result } from '../contracts/types';
import { CANCEL_COMBO, DICTATION_TIMING } from '../settings/defaults';
import type { DictationDeps, DictationEvent, DictationMachine, DictationState } from './types';

const SAMPLES_PER_MS = 16;

type StopReason = 'user' | 'silence' | 'mic_lost' | 'lock';
type CancelReason = 'escape' | 'tap' | 'no_first_frame' | 'mic_lost' | 'suspend';
type FinishResult = Awaited<ReturnType<DictationDeps['transcriber']['finish']>>;

interface Dictation {
  id: string;
  settings: Settings;
  startedAt: number;
  gotFirstFrame: boolean;
  /** Clock time of the first frame: the silence stop counts from here until something is heard as speech. */
  firstFrameAt: number | null;
  recordedSamples: number;
  /** Cancels the first-frame and silence-check timers. */
  timers: (() => void)[];
  firstFrameTimer: (() => void) | null;
  /** The pending silence check (§4.1 "No length limit"): one at a time, every 5 s from the first frame. */
  silenceTimer: (() => void) | null;
  /** A screen lock stopped the recording (D34): delivered by copy, never pasted. */
  copyOnly: boolean;
  abort: AbortController;
}

/** §4.1 "engine error" row: which message each engine error shows. */
export const ENGINE_ERROR_MESSAGE: Record<Exclude<EngineError, 'cancelled'>, MessageCode> = {
  timeout: 'transcribe_timeout',
  no_progress: 'transcribe_timeout',
  engine_missing: 'engine_failed',
  model_invalid: 'engine_failed',
  crashed: 'transcribe_failed',
  path_unsupported: 'whisper_path_unsupported',
};

export function createDictationMachine(deps: DictationDeps): DictationMachine {
  const { platform, recorder, transcriber, clock, logger } = deps;
  let state: DictationState = 'idle';
  let cur: Dictation | null = null;
  let escRegistered = false;
  let last: string | null = null;
  /** §4.1 silence stop and lock: "ignore the next dictate up" (hold mode: the key may still be down). */
  let ignoreNextUp = false;
  /** Shows `transcribe_partial` once the delivery message of a cut-short dictation has had its time. */
  let cancelPartialNotice: (() => void) | null = null;

  const unsubscribe = [
    recorder.on('firstFrame', onFirstFrame),
    recorder.on('lost', onMicLost),
    recorder.onFrames(onFrames),
  ];

  // ---- helpers ----

  function isCurrent(id: string, st: DictationState): boolean {
    return cur !== null && cur.id === id && state === st;
  }

  function ignore(event: DictationEvent, stale = false): void {
    deps.emit({ type: 'ignored', state, event, stale });
  }

  function message(
    code: MessageCode,
    showMs: number | null = DICTATION_TIMING.errorShowMs,
    params?: Record<string, string>,
  ): void {
    deps.emit(params === undefined ? { type: 'message', code, showMs } : { type: 'message', code, showMs, params });
  }

  /** Sets the state (synchronously) and keeps Esc registered exactly while recording or transcribing. */
  function enter(next: DictationState): void {
    state = next;
    const wantEsc = next === 'recording' || next === 'transcribing';
    if (wantEsc && !escRegistered) {
      const r = platform.hotkeys.register('cancel', CANCEL_COMBO, { down: escape, up: () => undefined });
      escRegistered = r.ok;
      if (!r.ok) logger.event('hotkey_failed', { id: 'cancel', combo: 'Escape', error: r.error });
    } else if (!wantEsc && escRegistered) {
      platform.hotkeys.unregister('cancel');
      escRegistered = false;
    }
    if (next === 'idle') cur = null;
    deps.emit({ type: 'state', state: next, dictationId: cur?.id ?? null });
  }

  function clearTimers(d: Dictation): void {
    for (const cancel of d.timers) cancel();
    d.timers = [];
    d.firstFrameTimer = null;
    d.silenceTimer?.();
    d.silenceTimer = null;
  }

  function recordedMs(d: Dictation): number {
    return d.recordedSamples / SAMPLES_PER_MS;
  }

  // ---- inputs ----

  function dictateDown(): void {
    switch (state) {
      case 'idle':
        ignoreNextUp = false;
        if (!deps.hasModel()) {
          message('model_missing');
          deps.emit({ type: 'openSettings', page: 'models' });
          return;
        }
        start();
        return;
      case 'recording': {
        const d = cur as Dictation;
        if (d.settings.shortcut.mode === 'hold') return ignore('dictateDown'); // auto-repeat while held
        if (clock.now() - d.startedAt < DICTATION_TIMING.bounceMs) return ignore('dictateDown'); // key bounce
        stop(d, 'user');
        return;
      }
      case 'transcribing':
      case 'delivering':
        message('busy', DICTATION_TIMING.hintShowMs);
        return;
    }
  }

  function dictateUp(): void {
    if (ignoreNextUp) {
      ignoreNextUp = false;
      return ignore('dictateUp');
    }
    if (state !== 'recording') return ignore('dictateUp');
    const d = cur as Dictation;
    if (d.settings.shortcut.mode !== 'hold') return ignore('dictateUp');
    if (clock.now() - d.startedAt < d.settings.shortcut.tapThresholdMs) {
      cancelRecording(d, 'tap');
      message('tap_hint', DICTATION_TIMING.hintShowMs);
      return;
    }
    stop(d, 'user');
  }

  function escape(): void {
    if (state === 'recording') {
      cancelRecording(cur as Dictation, 'escape');
      message('cancelled');
    } else if (state === 'transcribing') {
      abortTranscribing(cur as Dictation);
      message('cancelled');
    } else ignore('escape');
  }

  function suspend(): void {
    if (state === 'recording') cancelRecording(cur as Dictation, 'suspend');
    else if (state === 'transcribing') {
      abortTranscribing(cur as Dictation);
      message('cancelled');
    } else ignore('suspend'); // idle; delivering is not interrupted
  }

  function lock(): void {
    // D34: a lock never cancels. While recording it stops as a dictate press would, and the dictation is delivered by
    // copy even if the session is unlocked by then. While transcribing, delivery finds the session locked and copies.
    if (state !== 'recording') return ignore('lock');
    const d = cur as Dictation;
    d.copyOnly = true;
    if (d.settings.shortcut.mode === 'hold') ignoreNextUp = true;
    stop(d, 'lock');
  }

  // ---- recording ----

  function start(): void {
    cancelPartialNotice?.();
    cancelPartialNotice = null;
    const settings = deps.settings();
    const id = deps.newId();
    const d: Dictation = {
      id,
      settings,
      startedAt: clock.now(),
      gotFirstFrame: false,
      firstFrameAt: null,
      recordedSamples: 0,
      timers: [],
      firstFrameTimer: null,
      silenceTimer: null,
      copyOnly: false,
      abort: new AbortController(),
    };
    cur = d;
    enter('recording');
    transcriber.begin(id, {
      language: settings.speech.language,
      quality: settings.speech.quality,
      live: settings.speech.liveSegments,
    });
    d.firstFrameTimer = clock.setTimeout(() => onFirstFrameTimeout(id), DICTATION_TIMING.firstFrameTimeoutMs);
    d.timers.push(d.firstFrameTimer);
    recorder.start(id, { id: settings.audio.deviceId, label: settings.audio.deviceLabel }).then(
      (r) => onRecorderStarted(d, r),
      (err: unknown) => {
        logger.error('internal', err);
        onRecorderStarted(d, { ok: false, error: 'mic_unavailable' });
      },
    );
  }

  function onRecorderStarted(
    d: Dictation,
    r: Result<{ usedFallback: boolean; fallbackLabel: string | null }, 'mic_denied' | 'mic_unavailable'>,
  ): void {
    if (!isCurrent(d.id, 'recording')) {
      // Cancelled before the microphone opened: close it again, unless another dictation is using it now.
      if (r.ok && cur?.id !== d.id && state !== 'recording') {
        recorder.cancel().catch((err: unknown) => logger.error('internal', err));
      }
      return ignore('recorderStarted', true);
    }
    if (!r.ok) {
      logger.error(r.error);
      clearTimers(d);
      transcriber.abort();
      enter('idle');
      message(r.error);
      return;
    }
    logger.event('recording_started', { dictationId: d.id, fallback: r.value.usedFallback });
    if (r.value.usedFallback) {
      message('mic_fallback', DICTATION_TIMING.errorShowMs, {
        name: d.settings.audio.deviceLabel ?? r.value.fallbackLabel ?? '',
      });
    }
  }

  function onFirstFrame(): void {
    if (state !== 'recording' || cur === null || cur.gotFirstFrame) return ignore('firstFrame', state !== 'recording');
    const d = cur;
    d.gotFirstFrame = true;
    d.firstFrameTimer?.();
    d.firstFrameTimer = null;
    d.firstFrameAt = clock.now();
    scheduleSilenceCheck(d);
    logger.event('recording_first_frame', { dictationId: d.id, ms: clock.now() - d.startedAt });
    deps.emit({ type: 'cue', cue: 'start' });
    deps.emit({ type: 'recording', language: d.settings.speech.language, startedAt: d.startedAt });
  }

  function onFrames(samples: Int16Array): void {
    // Frames outside recording are dropped silently (about ten a second; not table events).
    if (state !== 'recording' || cur === null) return;
    cur.recordedSamples += samples.length;
    transcriber.push(samples);
  }

  function onFirstFrameTimeout(id: string): void {
    if (!isCurrent(id, 'recording')) return ignore('firstFrameTimeout', true);
    const d = cur as Dictation;
    if (d.gotFirstFrame) return ignore('firstFrameTimeout');
    logger.error('mic_not_responding');
    cancelRecording(d, 'no_first_frame');
    message('mic_not_responding');
  }

  function scheduleSilenceCheck(d: Dictation): void {
    d.silenceTimer = clock.setTimeout(() => onSilenceCheck(d.id), DICTATION_TIMING.silenceCheckMs);
  }

  /**
   * §4.1 silence stop (D34): every 5 s, read when speech was last heard (counted from the first frame if never);
   * after 3 minutes without, stop as a dictate press would, so what was said is transcribed and delivered.
   */
  function onSilenceCheck(id: string): void {
    if (!isCurrent(id, 'recording')) return ignore('silenceCheck', true);
    const d = cur as Dictation;
    d.silenceTimer = null;
    const heard = transcriber.lastSpeechAt();
    const since = Math.max(heard ?? -Infinity, d.firstFrameAt ?? d.startedAt);
    if (clock.now() - since < DICTATION_TIMING.silenceStopMs) return scheduleSilenceCheck(d);
    if (d.settings.shortcut.mode === 'hold') ignoreNextUp = true;
    stop(d, 'silence');
    message('silence_stop', DICTATION_TIMING.errorShowMs);
  }

  function onMicLost(): void {
    if (state !== 'recording' || cur === null) return ignore('micLost', true);
    const d = cur;
    if (recordedMs(d) >= d.settings.shortcut.tapThresholdMs) {
      stop(d, 'mic_lost');
      message('mic_lost');
    } else {
      cancelRecording(d, 'mic_lost');
      message('mic_lost');
    }
  }

  /** recording → idle without transcribing: the microphone closes and the audio is dropped. */
  function cancelRecording(d: Dictation, reason: CancelReason): void {
    clearTimers(d);
    recorder.cancel().catch((err: unknown) => logger.error('internal', err));
    transcriber.abort();
    logger.event('recording_stopped', {
      dictationId: d.id,
      durationMs: Math.round(recordedMs(d)),
      peakDbfs: null,
      reason,
    });
    enter('idle');
  }

  // ---- transcribing ----

  /** §4.1 "Stop": stop cue; recorder.stop(); remember the foreground target; transcriber.finish(). */
  function stop(d: Dictation, reason: StopReason): void {
    clearTimers(d);
    enter('transcribing');
    deps.emit({ type: 'cue', cue: 'stop' });
    deps.emit({ type: 'writing', progress: null });
    const stopped = recorder.stop().catch((err: unknown) => {
      logger.error('internal', err);
      return { ok: false, error: 'no_audio' } as const;
    });
    // D4: the paste target is the window in front at key release.
    const target = platform.focus.foregroundTarget().catch((err: unknown): ForegroundTarget | null => {
      logger.error('internal', err);
      return null;
    });
    void transcribe(d, reason, stopped, target);
  }

  function abortTranscribing(d: Dictation): void {
    d.abort.abort();
    transcriber.abort();
    enter('idle');
  }

  async function transcribe(
    d: Dictation,
    reason: StopReason,
    stopping: Promise<Result<{ durationMs: number; peakDbfs: number }, 'no_audio'>>,
    targeting: Promise<ForegroundTarget | null>,
  ): Promise<void> {
    const stopped = await stopping;
    if (!isCurrent(d.id, 'transcribing')) return ignore('recorderStopped', true);
    logger.event('recording_stopped', {
      dictationId: d.id,
      durationMs: stopped.ok ? stopped.value.durationMs : 0,
      peakDbfs: stopped.ok ? stopped.value.peakDbfs : null,
      reason,
    });
    if (!stopped.ok) {
      transcriber.abort();
      enter('idle');
      message('no_speech');
      return;
    }
    const durationMs = stopped.value.durationMs;

    let result: FinishResult;
    try {
      result = await transcriber.finish(d.abort.signal, (fraction) => {
        if (isCurrent(d.id, 'transcribing')) deps.emit({ type: 'writing', progress: fraction });
        else ignore('progress', true);
      });
    } catch (err) {
      logger.error('internal', err);
      result = { ok: false, error: 'crashed' };
    }
    if (!isCurrent(d.id, 'transcribing')) return ignore('transcriberFinished', true);

    if (!result.ok) {
      if (result.error === 'no_speech') {
        enter('idle');
        message('no_speech');
        return;
      }
      logger.error(result.error);
      enter('idle');
      message(result.error === 'cancelled' ? 'cancelled' : ENGINE_ERROR_MESSAGE[result.error]);
      return;
    }
    if (result.value.text.trim() === '') {
      enter('idle');
      message('no_speech');
      return;
    }

    // §4.1 "Cut short": the earlier segments' text is delivered as usual; the cause goes to the log (a code only).
    const cutShort = result.value.cutShort;
    if (cutShort !== null) logger.error(cutShort);
    const target = await targeting;
    if (!isCurrent(d.id, 'transcribing')) return ignore('targetFound', true);
    enter('delivering');
    const shownMs = await deliver(d, result.value.text, result.value.language, durationMs, target);
    if (cutShort !== null && shownMs !== null) partialNoticeAfter(shownMs);
  }

  /** `transcribe_partial` follows the delivery message once that has had its time, unless a dictation started. */
  function partialNoticeAfter(ms: number): void {
    cancelPartialNotice?.();
    cancelPartialNotice = clock.setTimeout(() => {
      cancelPartialNotice = null;
      if (state === 'idle') message('transcribe_partial');
      else ignore('partialNotice', true);
    }, ms);
  }

  // ---- delivering ----

  async function deliver(
    d: Dictation,
    text: string,
    language: string,
    durationMs: number,
    target: ForegroundTarget | null,
  ): Promise<number | null> {
    const { restoreDelayMs } = d.settings.paste;
    // D34: after a lock while recording, the text goes to the clipboard and history, never into a window.
    const method = d.copyOnly ? 'copyOnly' : d.settings.paste.method;
    let delivered: Result<void, PasteError>;
    try {
      delivered = await platform.paste.deliver(text, { method, restoreDelayMs, expectedTarget: target });
    } catch (err) {
      // deliver never throws (§3.3); if it does anyway, treat it as a failed paste and copy instead.
      logger.error('internal', err);
      delivered = { ok: false, error: 'inject_failed' };
    }
    logger.event('delivery', {
      dictationId: d.id,
      method,
      result: delivered.ok ? 'pasted' : 'error',
      error: delivered.ok ? null : delivered.error,
    });
    if (!isCurrent(d.id, 'delivering')) {
      ignore('delivered', true);
      return null;
    }

    if (delivered.ok) {
      finishDelivery(d, text, language, durationMs, 'pasted');
      message('done', DICTATION_TIMING.doneShowMs);
      return DICTATION_TIMING.doneShowMs;
    }

    let copied: Result<void, 'clipboard_busy'>;
    try {
      copied = await platform.paste.copy(text);
    } catch (err) {
      logger.error('internal', err);
      copied = { ok: false, error: 'clipboard_busy' };
    }
    if (!isCurrent(d.id, 'delivering')) {
      ignore('copied', true);
      return null;
    }
    finishDelivery(d, text, language, durationMs, 'copied');
    if (copied.ok) {
      message('copied', DICTATION_TIMING.copiedShowMs);
      return DICTATION_TIMING.copiedShowMs;
    }
    logger.error('copy_failed');
    message('copy_failed');
    return DICTATION_TIMING.errorShowMs;
  }

  /** History add; keep as last dictation; back to idle. */
  function finishDelivery(
    d: Dictation,
    text: string,
    language: string,
    durationMs: number,
    outcome: HistoryEntry['outcome'],
  ): void {
    last = text;
    const entry: HistoryEntry = {
      id: d.id,
      time: clock.now(),
      text,
      durationMs,
      language,
      model: d.settings.speech.model,
      outcome,
    };
    deps.history.add(entry).then(
      (r) => {
        if (!r.ok) logger.error(historyErrorCode(r.error));
      },
      (err: unknown) => logger.error('internal', err),
    );
    enter('idle');
  }

  return {
    state: () => state,
    dictationId: () => cur?.id ?? null,
    lastDictation: () => last,
    dictateDown,
    dictateUp,
    escape,
    suspend,
    lock,
    dispose() {
      for (const off of unsubscribe) off();
      cancelPartialNotice?.();
      cancelPartialNotice = null;
    },
  };
}

function historyErrorCode(error: 'disk_full' | 'io'): ErrorCode {
  return error === 'disk_full' ? 'disk_full' : 'internal';
}
