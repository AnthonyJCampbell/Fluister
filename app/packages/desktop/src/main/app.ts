// Composition root (SPEC §3.4): createApp(deps) wires core, platform, engine and adapters.
// S16a (walking skeleton): main.ts calls it in test mode with the fakes (test-hook.ts); the overlay is a stub that
// records what it would show. S16 passes the real Windows platform, engines and recorder, and maps the machine to
// the real overlay (S17), tray and lifecycle.
import type { InstalledModel, SpeechEngine } from '@fluister/core/contracts/engine';
import type { MessageCode } from '@fluister/core/contracts/errors';
import type { Platform } from '@fluister/core/contracts/platform';
import type { Clock, Recorder, Transcriber, Vad } from '@fluister/core/contracts/ports';
import type { HistoryStore, SettingsStore } from '@fluister/core/contracts/stores';
import type { Language } from '@fluister/core/contracts/types';
import { createDictationMachine, type DictationEffect, type DictationMachine } from '@fluister/core/dictation/index';
import type { FlushableLogger } from '@fluister/core/log/index';
import { DICTATION_TIMING } from '@fluister/core/settings/defaults';
import { filterTranscript } from '@fluister/core/text/filter/index';
import { format } from '@fluister/core/text/format/index';
import { createTranscriber, type FilterInput, type FilterOutput } from '@fluister/core/transcribe/index';

/** What the overlay shows (S17 renders it; S16a only records it). */
export type OverlayView =
  | { kind: 'hidden' }
  | { kind: 'recording'; language: Language; startedAt: number }
  | { kind: 'writing'; progress: number | null }
  | { kind: 'message'; code: MessageCode; params?: Record<string, string> };

export interface OverlaySink {
  show(view: OverlayView): void;
}

export interface AppDeps {
  platform: Platform;
  engine: SpeechEngine;
  /** null when no VAD is available; the pipeline then runs without live cuts or silence shortening. */
  vad: Vad | null;
  recorder: Recorder;
  clock: Clock;
  logger: FlushableLogger;
  settings: SettingsStore;
  history: HistoryStore;
  overlay: OverlaySink;
  /** The installed model for a catalogue id, or null if it is not installed. */
  findModel(id: string): Promise<InstalledModel | null>;
  /** Real-time factor from app/models/measured.json, or null if unknown. */
  measuredRtf(modelId: string): number | null;
  newId(): string;
  /** Plays a sound cue (§5.6); S14 provides playCue, S16a records it. */
  playCue?(cue: 'start' | 'stop'): void;
}

export interface FluisterApp {
  machine: DictationMachine;
  transcriber: Transcriber;
  /** Unregisters shortcuts, aborts any dictation, disposes the engine, flushes logs. */
  quit(): Promise<void>;
}

/** §4.5 on the pipeline's filter port: S8's filter over the joined segments. */
export function pipelineFilter(input: FilterInput): FilterOutput {
  const transcript = { language: '', speechMs: input.speechMs, segments: input.segments };
  const text = filterTranscript(transcript, input.audioMs);
  const segmentsDropped = input.segments.filter(
    (s) => filterTranscript({ language: '', speechMs: input.speechMs, segments: [s] }, input.audioMs) === '',
  ).length;
  return { text, segmentsDropped };
}

/**
 * Start-up order of §4.11 that S16a covers: load settings → load history → load the engine and self-test →
 * register the dictate shortcut. (Single instance and the audio folder stay in main.ts / S16.)
 */
export async function createApp(deps: AppDeps): Promise<FluisterApp> {
  const { platform, engine, logger, clock } = deps;

  const loaded = await deps.settings.load();
  logger.event('settings_loaded', { ...loaded });
  await deps.history.load();

  const overlay = createOverlayDriver(deps.overlay, clock);
  const modelId = deps.settings.get().speech.model;
  const model = await deps.findModel(modelId);
  if (model !== null) {
    const load = await engine.load(model);
    const test = load.ok ? await engine.selfTest() : load;
    logger.event('engine_selftest', {
      ok: test.ok,
      cpuVariant: test.ok ? test.value.cpuVariant : null,
      ms: test.ok ? test.value.ms : null,
    });
    // §4.4.3/§4.4.4: a failure shows engine_failed. The model is installed, so it is never model_missing.
    if (!test.ok) {
      logger.error(test.error);
      overlay.message({ kind: 'message', code: 'engine_failed' }, DICTATION_TIMING.errorShowMs);
    }
  }

  const transcriber = createTranscriber({
    engine,
    vad: deps.settings.get().audio.vad ? deps.vad : null,
    clock,
    logger,
    model: () => ({ id: modelId, rtf: deps.measuredRtf(modelId) }),
    autoFallback: () => deps.settings.get().speech.autoFallback,
    filter: pipelineFilter,
    format: (text) => {
      const t = deps.settings.get().text;
      return t.format ? format(text, t) : text;
    },
    // Through the driver, so the writing progress that follows does not replace it for its display time.
    onLongForecast: (minutes) =>
      overlay.message(
        { kind: 'message', code: 'long_forecast', params: { minutes: String(minutes) } },
        DICTATION_TIMING.errorShowMs,
      ),
    canForceLanguage: engine.id !== 'parakeet',
  });

  const machine = createDictationMachine({
    platform,
    recorder: deps.recorder,
    transcriber,
    clock,
    logger,
    history: deps.history,
    settings: () => deps.settings.get(),
    hasModel: () => model !== null,
    newId: deps.newId,
    emit: (effect) => onEffect(effect),
  });

  function onEffect(effect: DictationEffect): void {
    switch (effect.type) {
      case 'cue':
        if (deps.settings.get().sounds) deps.playCue?.(effect.cue);
        return;
      case 'recording':
        overlay.activity({ kind: 'recording', language: effect.language, startedAt: effect.startedAt });
        return;
      case 'writing':
        overlay.activity({ kind: 'writing', progress: effect.progress });
        return;
      case 'message':
        overlay.message(
          effect.params === undefined
            ? { kind: 'message', code: effect.code }
            : { kind: 'message', code: effect.code, params: effect.params },
          effect.showMs,
        );
        return;
      case 'state':
        // Back to idle with no message hides the pill; messages arrive after the state change.
        if (effect.state === 'recording') overlay.newDictation();
        if (effect.state === 'idle') overlay.idle();
        return;
      case 'openSettings': // Settings window: S18.
      case 'ignored': // debug level; the Logger has no debug events (§6).
        return;
    }
  }

  const combo = deps.settings.get().shortcut.combo;
  const registered = platform.hotkeys.register('dictate', combo, {
    down: () => machine.dictateDown(),
    up: () => machine.dictateUp(),
  });
  const comboText = [...combo.mods, combo.key].join('+');
  if (registered.ok) logger.event('hotkey_registered', { id: 'dictate', combo: comboText });
  else {
    logger.event('hotkey_failed', { id: 'dictate', combo: comboText, error: registered.error });
    // §4.2: the app keeps running and says so. Opening Settings › General waits for the Settings window (S18).
    overlay.message(
      { kind: 'message', code: 'hotkey_in_use', params: { shortcut: comboText } },
      DICTATION_TIMING.errorShowMs,
    );
  }

  return {
    machine,
    transcriber,
    async quit() {
      if (machine.state() === 'recording' || machine.state() === 'transcribing') machine.escape();
      platform.hotkeys.unregisterAll();
      machine.dispose();
      await engine.dispose();
      await logger.flush();
    },
  };
}

interface OverlayDriver {
  /** A new dictation started: whatever message is still up gives way to its first view. */
  newDictation(): void;
  /**
   * The base view while a dictation runs. A timed message of this dictation stays over it, except that releasing
   * the key (the first writing view) shows at once.
   */
  activity(view: Extract<OverlayView, { kind: 'recording' | 'writing' }>): void;
  /** Shows a message over the base view; with showMs null it stays until the next overlay change. */
  message(view: OverlayView, showMs: number | null): void;
  /** The machine went idle: there is no base view any more. */
  idle(): void;
}

interface ShownMessage {
  sticky: boolean;
  /** Left over from an earlier dictation. */
  stale: boolean;
  cancelExpiry: () => void;
}

/** Keeps a base view (recording or writing) apart from a timed message, which gives way to the base again. */
function createOverlayDriver(sink: OverlaySink, clock: Clock): OverlayDriver {
  let base: OverlayView = { kind: 'hidden' };
  let message: ShownMessage | null = null;
  let shown: OverlayView = base;
  function show(view: OverlayView): void {
    shown = view;
    sink.show(view);
  }
  function showBase(): void {
    message?.cancelExpiry();
    message = null;
    // A hidden overlay is not hidden again.
    if (base.kind !== 'hidden' || shown.kind !== 'hidden') show(base);
  }
  return {
    newDictation() {
      if (message !== null) message.stale = true;
    },
    activity(view) {
      const released = view.kind === 'writing' && base.kind !== 'writing';
      base = view;
      if (message !== null && !message.sticky && !message.stale && !released) return;
      showBase();
    },
    message(view, showMs) {
      message?.cancelExpiry();
      const next: ShownMessage = { sticky: showMs === null, stale: false, cancelExpiry: () => undefined };
      message = next;
      if (showMs !== null) {
        next.cancelExpiry = clock.setTimeout(() => {
          if (message === next) showBase();
        }, showMs);
      }
      show(view);
    },
    idle() {
      base = { kind: 'hidden' };
      const before = message;
      if (before !== null && !before.sticky) return; // a timed message stays for its own time
      // The machine sends a following message in the same turn; do not hide just before it.
      queueMicrotask(() => {
        if (message === before) showBase();
      });
    },
  };
}
