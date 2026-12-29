// Composition root (SPEC §3.4): createApp(deps) wires core, platform, engine and adapters. main.ts calls it with the
// real Windows Platform, the Parakeet speech host, the recorder and overlay windows and the file stores; in test mode
// (test-hook.ts) with the fakes. Electron-free, so the unit tests run it on fakes.
//
// What S16 decides here: the machine → overlay mapping (S17's overlay model, §5.2), when the cues play (§5.6), the
// tray status (§5.3, §5.1), notifications in accessibility mode (§5.6), Copy last dictation (§4.7), language and model
// choice from the tray, engine reload on a model change, power events (§4.1, §4.2, §4.11), the VAD watch (§4.4.4, D29)
// and the quit order (§4.11).
import type { InstalledModel, SpeechEngine } from '@fluister/core/contracts/engine';
import type { Settings } from '@fluister/core/contracts/settings';
import type { MessageCode } from '@fluister/core/contracts/errors';
import type { Platform } from '@fluister/core/contracts/platform';
import type { Clock, Recorder, Transcriber, Vad } from '@fluister/core/contracts/ports';
import type { HistoryStore, SettingsStore } from '@fluister/core/contracts/stores';
import type { HistoryLimit } from '@fluister/core/contracts/history';
import type { HotkeyId, KeyCombo, Language, Result } from '@fluister/core/contracts/types';
import { createDictationMachine, type DictationEffect, type DictationMachine } from '@fluister/core/dictation/index';
import type { FlushableLogger } from '@fluister/core/log/index';
import { CANCEL_COMBO, DICTATION_TIMING } from '@fluister/core/settings/defaults';
import { filterTranscript } from '@fluister/core/text/filter/index';
import { format } from '@fluister/core/text/format/index';
import { writeNumbers } from '@fluister/core/text/numbers/index';
import { joinPieces, type JoinOptions } from '@fluister/core/text/tidy/index';
import { applyWords } from '@fluister/core/text/words/index';
import { createTranscriber, type FilterInput, type FilterOutput } from '@fluister/core/transcribe/index';
import type { OverlayRequest } from '../overlay/model';
import { keepAwakeMode, type KeepAwake } from './adapters/keep-awake';
import { vadAfterFirstFrame } from './adapters/recorder';
import { createVadWatch } from './lifecycle/vad-guard';

/** The part of S17's overlay (overlay-window.ts) the app drives. Tests pass createOverlayModel behind it. */
export interface OverlayPort {
  /** The machine entered recording. Optional for harnesses that only record what is shown. */
  begin?(): void;
  /** `showMs` applies to messages; null keeps it until the next change. */
  show(view: OverlayRequest, showMs?: number | null): void;
  /** The machine is idle again. */
  idle?(): void;
  /** Waveform input while recording. */
  level?(peakDbfs: number): void;
}

/** What the overlay shows (S17's IPC type); re-exported for the harnesses that record it. */
export type { OverlayView } from '../shared/ipc/overlay';

export type CueName = 'start' | 'stop' | 'done' | 'error';

/** The tray icon and tooltip state (§5.1, §5.3). */
export type AppStatus = 'idle' | 'recording' | 'writing' | 'error';

export type PowerEvent = 'suspend' | 'resume' | 'lock-screen' | 'unlock-screen';

export interface AppDeps {
  platform: Platform & {
    hotkeys: Platform['hotkeys'] & {
      /** Result per registered shortcut (S12). Without it, the dictate shortcut is registered anew. */
      reregisterAll?(): ReadonlyMap<HotkeyId, Result<void, string>>;
    };
  };
  engine: SpeechEngine;
  /**
   * More engines, by `InstalledModel.engine` (S11 registers Whisper next to Parakeet, D27). A model of such an engine is
   * loaded and transcribed by it; every other model by `engine`.
   */
  engines?: Partial<Record<InstalledModel['engine'], SpeechEngine>>;
  /** null when no VAD is available; the pipeline then runs without live cuts or silence shortening. */
  vad: Vad | null;
  /** Set when the VAD failed its catalogue check or its self-test at start-up (§4.4.4): the self-test fails. */
  vadProblem?: 'model_invalid' | 'engine_failed' | null;
  recorder: Recorder;
  clock: Clock;
  logger: FlushableLogger;
  settings: SettingsStore;
  /**
   * The history store, or a function that creates it with the configured limit once the settings are loaded. The real
   * app passes a function: a file store loading with its default limit trims a longer history (§4.8).
   */
  history: HistoryStore | ((limit: HistoryLimit) => HistoryStore);
  overlay: OverlayPort;
  /** The installed model for a catalogue id, or null if it is not installed. */
  findModel(id: string): Promise<InstalledModel | null>;
  /** Real-time factor from app/models/measured.json, or null if unknown. */
  measuredRtf(modelId: string): number | null;
  newId(): string;
  /** Plays a sound cue (§5.6) from the recorder window (S14's playCue). */
  playCue?(cue: CueName): void;
  /** Whether a screen reader or other assistive technology is on (`app.isAccessibilitySupportEnabled()`). */
  accessibility?(): boolean;
  /** Shows a Windows notification (§5.6). Called only in accessibility mode, for errors and the copied message. */
  notify?(code: MessageCode, params?: Record<string, string>): void;
  /** The tray status changed. */
  onStatus?(status: AppStatus): void;
  /** Whether the machine runs on battery (`powerMonitor.isOnBatteryPower()`), for the `power` log event. */
  onBattery?(): boolean;
  /** An error that needs a setting opens the matching page (§5.4); the Settings window is S18's. */
  openSettings?(page: 'models' | 'general'): void;
  /** §4.1 "Staying awake" (D34): a power blocker held exactly while the machine is not idle (adapters/keep-awake). */
  keepAwake?: KeepAwake;
}

export interface FluisterApp {
  machine: DictationMachine;
  transcriber: Transcriber;
  status(): AppStatus;
  /** Copies the last dictation (tray "Copy last dictation", §4.7). */
  copyLast(): Promise<void>;
  /** The `speech.language` setting. */
  language(): Language;
  setLanguage(language: Language): Promise<void>;
  setModel(id: string): Promise<void>;
  /** Paste-last shortcut (S25): delivers the last dictation like a dictation would. Ignored unless idle or if none is kept. */
  pasteLast(): Promise<void>;
  /** Cycle-language shortcut (S25): English → Nederlands → Auto → English. */
  cycleLanguage(): Promise<void>;
  /** Registers `pasteLast` and `cycleLanguage` from the settings, and unregisters those set to null. */
  registerOptionalShortcuts(): void;
  /** Settings › General: registers one combo (null clears it). On failure the previous combo stays registered. */
  applyOptionalShortcut(
    id: 'pasteLast' | 'cycleLanguage',
    combo: KeyCombo | null,
  ): Result<void, 'in_use' | 'invalid' | 'permission'>;
  /** The id of the model the engine has loaded, or the selected one if none is installed. */
  modelId(): string;
  power(event: PowerEvent): void;
  /** Aborts any dictation, unregisters shortcuts, disposes the engine, flushes logs (§4.11). */
  quit(): Promise<void>;
}

/** §4.5 on the pipeline's filter port: S8's filter, joined by the tidy step (D39) when `join` asks for it. */
export function pipelineFilter(
  input: FilterInput,
  join: JoinOptions = { tidy: false, paragraphs: false },
): FilterOutput {
  const transcript = { language: '', speechMs: input.speechMs, segments: input.segments };
  const text = filterTranscript(transcript, input.audioMs, (kept) =>
    joinPieces(
      kept.map((k) => ({ text: k.text, pauseMs: input.pausesMs?.[k.index] ?? null })),
      join,
    ),
  );
  const segmentsDropped = input.segments.filter(
    (s) => filterTranscript({ language: '', speechMs: input.speechMs, segments: [s] }, input.audioMs) === '',
  ).length;
  return { text, segmentsDropped };
}

/** Typing sends a line break as Enter, which can send a message, so paragraphs are never added there (D39). */
export function joinOptions(settings: Settings): JoinOptions {
  return { tidy: settings.text.tidy, paragraphs: settings.text.paragraphs && settings.paste.method !== 'type' };
}

/** Numbers (§4.6a), the formatter (§4.6), then the word list (§4.6b), which has the last word. */
export function formatDictation(text: string, t: Settings['text']): string {
  const numbered = t.numbers ? writeNumbers(text) : text;
  return applyWords(t.format ? format(numbered, t) : numbered, t.words);
}

/** Messages that end a dictation badly: error cue, error tray icon, notification in accessibility mode. */
const ERROR_CODES: ReadonlySet<MessageCode> = new Set<MessageCode>([
  'model_missing',
  'mic_denied',
  'mic_unavailable',
  'mic_not_responding',
  'mic_lost',
  'no_speech',
  'transcribe_timeout',
  'transcribe_failed',
  'engine_failed',
  'copy_failed',
  'hotkey_in_use',
]);

/** Same combo regardless of modifier order. */
export const comboKey = (c: KeyCombo): string => [...c.mods].sort().join('+') + '+' + c.key;
export const comboText = (combo: { mods: readonly string[]; key: string }): string =>
  [...combo.mods, combo.key].join('+');

/**
 * Start-up order of §4.11 from "load settings" on (single instance and the audio folder are main.ts's): settings →
 * history → engine load and self-test → shortcuts. The tray and the Welcome window follow in main.ts.
 */
export async function createApp(deps: AppDeps): Promise<FluisterApp> {
  const { platform, logger, clock, overlay } = deps;

  // The engine of the loaded model's family; the pipeline sees whichever is active (S11).
  let active: SpeechEngine = deps.engine;
  const engineFor = (m: InstalledModel): SpeechEngine => deps.engines?.[m.engine] ?? deps.engine;
  const allEngines = (): SpeechEngine[] => [...new Set([deps.engine, ...Object.values(deps.engines ?? {})])];
  const engine: SpeechEngine = {
    get id() {
      return active.id;
    },
    load: (m) => active.load(m),
    transcribe: (audio, options, signal) => active.transcribe(audio, options, signal),
    selfTest: () => active.selfTest(),
    dispose: async () => {
      await Promise.all(allEngines().map((e) => e.dispose()));
    },
  };

  const loaded = await deps.settings.load();
  logger.event('settings_loaded', { ...loaded });
  if (loaded.corrupt) overlay.show({ kind: 'message', code: 'settings_corrupt' }, DICTATION_TIMING.errorShowMs);
  // The store gets the limit before it reads the file: loading with the default would trim a longer history.
  let historyLimit = deps.settings.get().history.limit;
  const history = typeof deps.history === 'function' ? deps.history(historyLimit) : deps.history;
  await history.load();
  if (typeof deps.history !== 'function') await history.setLimit(historyLimit);

  /** Assigned once the engine is loaded; messages shown before that have no dictation to look at. */
  const current: { machine: DictationMachine | null } = { machine: null };

  // ---- status (tray) ----
  let status: AppStatus = 'idle';
  let cancelErrorStatus: (() => void) | null = null;
  function setStatus(next: AppStatus): void {
    if (next !== 'error') {
      cancelErrorStatus?.();
      cancelErrorStatus = null;
    }
    if (next === status) return;
    status = next;
    deps.onStatus?.(next);
  }

  // ---- messages: overlay, cue, notification, tray ----
  function message(
    code: MessageCode,
    showMs: number | null,
    params?: Record<string, string>,
    opts: { cue: boolean } = { cue: true },
  ): void {
    overlay.show(params === undefined ? { kind: 'message', code } : { kind: 'message', code, params }, showMs);
    const isError = ERROR_CODES.has(code);
    if (opts.cue && deps.settings.get().sounds) {
      if (code === 'done' || code === 'copied') deps.playCue?.('done');
      else if (isError) deps.playCue?.('error');
    }
    if ((isError || code === 'copied') && deps.accessibility?.() === true) deps.notify?.(code, params);
    // Only when no dictation is under way: after mic_lost the machine is already writing, and that status stays.
    if (isError && (current.machine?.state() ?? 'idle') === 'idle') {
      setStatus('error');
      cancelErrorStatus?.();
      cancelErrorStatus = clock.setTimeout(() => {
        cancelErrorStatus = null;
        if (status === 'error') setStatus('idle');
      }, showMs ?? DICTATION_TIMING.errorShowMs);
    }
  }

  // ---- model and engine ----
  let modelId = deps.settings.get().speech.model;
  let model: InstalledModel | null = null;
  async function loadModel(id: string, startUp: boolean): Promise<void> {
    modelId = id;
    model = await deps.findModel(id);
    if (model === null) return; // not installed: the first dictation shows model_missing
    const next = engineFor(model);
    if (next !== active) {
      // An extra engine that is left frees its model (a whisper-server ends). The main engine stays as it is: its
      // dispose is final (Parakeet's speech-host link).
      if (active !== deps.engine) await active.dispose();
      active = next;
    }
    const load = await engine.load(model);
    const test = load.ok ? await engine.selfTest() : load;
    const vadOk = deps.vadProblem === undefined || deps.vadProblem === null;
    logger.event('engine_selftest', {
      ok: test.ok && vadOk,
      cpuVariant: test.ok ? test.value.cpuVariant : null,
      ms: test.ok ? test.value.ms : null,
    });
    // §4.4.3/§4.4.4: a failure shows engine_failed (path_unsupported: whisper_path_unsupported, D33). The model is
    // installed, so it is never model_missing.
    if (!test.ok) logger.error(test.error);
    if (!vadOk) logger.error(deps.vadProblem!);
    const failure = !test.ok && test.error === 'path_unsupported' ? 'whisper_path_unsupported' : 'engine_failed';
    if (!test.ok || !vadOk) message(failure, DICTATION_TIMING.errorShowMs, undefined, { cue: !startUp });
  }
  await loadModel(modelId, true);

  // ---- pipeline, behind the VAD watch ----
  const watch = createVadWatch(logger);
  const pipeline = createTranscriber({
    engine,
    // S14b (#72): each VAD stream is built after the microphone's first frame, never between key-down and it.
    vad:
      deps.settings.get().audio.vad && deps.vad !== null
        ? watch.vad(vadAfterFirstFrame(deps.vad, deps.recorder, clock))
        : null,
    clock,
    logger,
    model: () => ({ id: modelId, rtf: deps.measuredRtf(modelId) }),
    autoFallback: () => deps.settings.get().speech.autoFallback,
    filter: (input) => pipelineFilter(input, joinOptions(deps.settings.get())),
    format: (text) => formatDictation(text, deps.settings.get().text),
    onLongForecast: (minutes) =>
      message('long_forecast', DICTATION_TIMING.errorShowMs, { minutes: String(minutes) }, { cue: false }),
    // Read per segment from the active engine (the pipeline's default rule): not for Parakeet.
  });
  const transcriber = watch.transcriber(pipeline);

  // ---- the machine ----
  // §4.7, D25: the machine does not know the clipboard history setting, so its paste calls get it added here.
  const clipboardHistory = (): boolean => deps.settings.get().paste.clipboardHistory;
  const machinePlatform: Platform = {
    ...platform,
    paste: {
      methods: () => platform.paste.methods(),
      deliver: (text, options) => platform.paste.deliver(text, { ...options, clipboardHistory: clipboardHistory() }),
      copy: (text) => platform.paste.copy(text, { clipboardHistory: clipboardHistory() }),
    },
  };
  const running: DictationMachine = createDictationMachine({
    platform: machinePlatform,
    recorder: deps.recorder,
    transcriber,
    clock,
    logger,
    history,
    settings: () => deps.settings.get(),
    hasModel: () => model !== null,
    newId: deps.newId,
    emit: (effect) => onEffect(effect),
  });
  current.machine = running;

  function onEffect(effect: DictationEffect): void {
    switch (effect.type) {
      case 'cue':
        if (deps.settings.get().sounds) deps.playCue?.(effect.cue);
        return;
      case 'recording':
        overlay.show({
          kind: 'recording',
          elapsedMs: Math.max(0, clock.now() - effect.startedAt),
          language: effect.language,
        });
        return;
      case 'writing':
        overlay.show({
          kind: 'writing',
          percent: effect.progress === null ? null : Math.round(Math.min(1, Math.max(0, effect.progress)) * 100),
        });
        return;
      case 'message':
        message(effect.code, effect.showMs, effect.params);
        return;
      case 'state':
        deps.keepAwake?.hold(keepAwakeMode(effect.state));
        if (effect.state === 'recording') {
          overlay.begin?.();
          setStatus('recording');
        } else if (effect.state === 'idle') {
          overlay.idle?.();
          setStatus('idle');
        } else {
          setStatus('writing');
        }
        return;
      case 'openSettings':
        deps.openSettings?.(effect.page);
        return;
      case 'ignored': // debug level; the Logger has no debug events (§6).
        return;
    }
  }

  const stopLevels = deps.recorder.onLevel((db) => overlay.level?.(db));

  // A model chosen in Settings or the tray: reload the engine (§4.4: warm from start-up until a model change).
  const stopSettings = deps.settings.onChange((s) => {
    if (s.speech.model !== modelId) void loadModel(s.speech.model, false);
    // §4.8: switching the limit trims at once; 0 deletes the file.
    if (s.history.limit !== historyLimit) {
      historyLimit = s.history.limit;
      void history.setLimit(historyLimit);
    }
  });

  // ---- shortcuts ----
  function registerDictate(): void {
    const combo = deps.settings.get().shortcut.combo;
    const registered = platform.hotkeys.register('dictate', combo, {
      down: () => running.dictateDown(),
      up: () => running.dictateUp(),
    });
    const text = comboText(combo);
    if (registered.ok) logger.event('hotkey_registered', { id: 'dictate', combo: text });
    else hotkeyFailed('dictate', registered.error);
  }
  function hotkeyFailed(id: HotkeyId, error: string): void {
    const optional = id === 'pasteLast' || id === 'cycleLanguage' ? deps.settings.get().shortcut[id] : null;
    const text =
      id === 'cancel'
        ? comboText(CANCEL_COMBO)
        : optional !== null
          ? comboText(optional)
          : comboText(deps.settings.get().shortcut.combo);
    logger.event('hotkey_failed', { id, combo: text, error });
    if (id === 'cancel') return; // Esc belongs to the machine, which reports its own failure
    // §4.2: the app keeps running, says so and opens Settings › General (once the Settings window exists, S18).
    message('hotkey_in_use', DICTATION_TIMING.errorShowMs, { shortcut: text }, { cue: false });
    deps.openSettings?.('general');
  }
  registerDictate();

  // ---- paste last and cycle language (S25) ----
  const LANGUAGE_CYCLE: readonly Language[] = ['en', 'nl', 'auto'];
  async function pasteLast(): Promise<void> {
    // Not during a dictation (delivery owns the clipboard); nothing kept: do nothing, no message (SPEC §4.9).
    const text = running.lastDictation();
    if (text === null || running.state() !== 'idle') return;
    const { method, restoreDelayMs } = deps.settings.get().paste;
    // The same delivery path as a dictation, with the clipboard-history setting added. The target is whatever
    // is focused when the shortcut is pressed; none (no window, locked screen) means the text is copied instead.
    const target = await platform.focus.foregroundTarget();
    const r = await machinePlatform.paste.deliver(text, { method, restoreDelayMs, expectedTarget: target });
    logger.event('delivery', {
      dictationId: null,
      method,
      result: r.ok ? 'pasted' : 'error',
      error: r.ok ? null : r.error,
    });
    if (r.ok || running.state() !== 'idle') return;
    // Unsafe to paste (elevated target, locked session…): same fallback as a dictation, the text goes to the clipboard.
    const copied = await machinePlatform.paste.copy(text);
    if (running.state() !== 'idle') return;
    if (copied.ok) message('copied', DICTATION_TIMING.copiedShowMs, undefined, { cue: false });
    else message('copy_failed', DICTATION_TIMING.errorShowMs);
  }
  async function cycleLanguage(): Promise<void> {
    const at = LANGUAGE_CYCLE.indexOf(deps.settings.get().speech.language);
    const next = LANGUAGE_CYCLE[(at + 1) % LANGUAGE_CYCLE.length]!;
    await deps.settings.update({ speech: { language: next } });
  }
  const optionalHandlers = {
    pasteLast: { down: () => void pasteLast(), up: () => undefined },
    cycleLanguage: { down: () => void cycleLanguage(), up: () => undefined },
  } as const;
  function registerOptionalShortcuts(): void {
    for (const id of ['pasteLast', 'cycleLanguage'] as const) {
      const combo = deps.settings.get().shortcut[id];
      platform.hotkeys.unregister(id);
      if (combo === null) continue;
      const r = platform.hotkeys.register(id, combo, optionalHandlers[id]);
      if (r.ok) logger.event('hotkey_registered', { id, combo: comboText(combo) });
      else hotkeyFailed(id, r.error);
    }
  }
  registerOptionalShortcuts();

  let quitting: Promise<void> | null = null;

  return {
    machine: running,
    transcriber,
    status: () => status,
    async copyLast() {
      // Not during a dictation: the message would replace its recording view, and delivery owns the clipboard.
      const text = running.lastDictation();
      if (text === null || running.state() !== 'idle') return;
      const r = await platform.paste.copy(text, { clipboardHistory: deps.settings.get().paste.clipboardHistory });
      if (running.state() !== 'idle') return; // a dictation started while the clipboard was being written
      if (r.ok) message('copied', DICTATION_TIMING.copiedShowMs, undefined, { cue: false });
      else message('copy_failed', DICTATION_TIMING.errorShowMs);
    },
    language: () => deps.settings.get().speech.language,
    pasteLast,
    cycleLanguage,
    registerOptionalShortcuts,
    applyOptionalShortcut(id, combo) {
      if (combo === null) {
        platform.hotkeys.unregister(id);
        return { ok: true, value: undefined };
      }
      // Compared by value: during capture unregisterAll has emptied the platform's own bindings.
      const { shortcut } = deps.settings.get();
      const other = id === 'pasteLast' ? shortcut.cycleLanguage : shortcut.pasteLast;
      const key = comboKey(combo);
      if (comboKey(shortcut.combo) === key || (other !== null && comboKey(other) === key)) {
        return { ok: false, error: 'in_use' };
      }
      const previous = shortcut[id];
      platform.hotkeys.unregister(id);
      const r = platform.hotkeys.register(id, combo, optionalHandlers[id]);
      if (!r.ok && previous !== null) platform.hotkeys.register(id, previous, optionalHandlers[id]);
      return r;
    },
    async setLanguage(language) {
      await deps.settings.update({ speech: { language } });
    },
    async setModel(id) {
      await deps.settings.update({ speech: { model: id } });
    },
    modelId: () => modelId,
    power(event) {
      logger.event('power', { event, onBattery: deps.onBattery?.() ?? null });
      if (event === 'suspend') running.suspend();
      else if (event === 'lock-screen') running.lock();
      else if (event === 'resume') {
        // §4.2: re-register every shortcut on resume. Esc stays the machine's own.
        const again = platform.hotkeys.reregisterAll?.();
        if (again === undefined) {
          platform.hotkeys.unregister('dictate');
          registerDictate();
          registerOptionalShortcuts();
          return;
        }
        for (const [id, r] of again) if (!r.ok) hotkeyFailed(id, r.error);
      }
    },
    quit() {
      quitting ??= (async () => {
        if (running.state() === 'recording' || running.state() === 'transcribing') running.escape();
        platform.hotkeys.unregisterAll();
        stopLevels();
        stopSettings();
        running.dispose();
        deps.keepAwake?.hold(null);
        cancelErrorStatus?.();
        await engine.dispose();
        await logger.flush();
      })();
      return quitting;
    },
  };
}
