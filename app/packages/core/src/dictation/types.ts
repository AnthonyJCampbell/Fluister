// SPEC §4.1: what the dictation state machine needs and what it tells the outside world. Core emits codes; the
// desktop (S16 wire-up, S17 overlay) renders them.
import type { MessageCode } from '../contracts/errors';
import type { HistoryEntry } from '../contracts/history';
import type { Platform } from '../contracts/platform';
import type { Clock, Logger, Recorder, Transcriber } from '../contracts/ports';
import type { Settings } from '../contracts/settings';
import type { Language, Result } from '../contracts/types';

export type DictationState = 'idle' | 'recording' | 'transcribing' | 'delivering';

/** The inputs of §4.1 that come from outside the recorder and transcriber. */
export type DictationInput = 'dictateDown' | 'dictateUp' | 'escape' | 'suspend' | 'lock';

/** Every event the machine can receive, for the "ignored" output. */
export type DictationEvent =
  | DictationInput
  | 'firstFrame'
  | 'firstFrameTimeout'
  | 'micLost'
  | 'silenceCheck'
  | 'partialNotice'
  | 'recorderStarted'
  | 'recorderStopped'
  | 'targetFound'
  | 'transcriberFinished'
  | 'progress'
  | 'delivered'
  | 'copied';

export type DictationEffect =
  /** The machine entered a state. Always emitted synchronously, before any await. */
  | { type: 'state'; state: DictationState; dictationId: string | null }
  /** A sound cue (§5.6). Only start and stop are decided here; S16 decides the rest. */
  | { type: 'cue'; cue: 'start' | 'stop' }
  /** Overlay "Recording 0:00" with the language badge; the elapsed time is counted from `startedAt` (Clock time). */
  | { type: 'recording'; language: Language; startedAt: number }
  /** Overlay "Writing…", with a fraction 0–1 when the pipeline reports progress. */
  | { type: 'writing'; progress: number | null }
  /**
   * A message from §5.7. `showMs` null: shown until the next overlay change. `params` fill the `{…}` placeholders;
   * the desktop shortens them for display (`mic_fallback` cuts the name to 20 characters).
   */
  | { type: 'message'; code: MessageCode; showMs: number | null; params?: Record<string, string> }
  /** An error that needs a setting opens the matching page (§5.4). */
  | { type: 'openSettings'; page: 'models' }
  /** An event that the table does not handle in this state, or that carries an older dictationId (debug only). */
  | { type: 'ignored'; state: DictationState; event: DictationEvent; stale: boolean };

export interface DictationDeps {
  platform: Pick<Platform, 'hotkeys' | 'focus' | 'paste'>;
  recorder: Recorder;
  transcriber: Transcriber;
  clock: Clock;
  logger: Logger;
  history: { add(entry: HistoryEntry): Promise<Result<void, 'disk_full' | 'io'>> };
  /** The current settings; read once per dictation, at dictate down. */
  settings(): Settings;
  /** Whether the selected speech model is installed (§4.1 first row). */
  hasModel(): boolean;
  /** A new, unique dictationId. */
  newId(): string;
  emit(effect: DictationEffect): void;
}

export interface DictationMachine {
  state(): DictationState;
  /** The current dictation, or null when idle. */
  dictationId(): string | null;
  /** The text of the last delivered dictation, kept in memory until quit (§4.7), even with history off. */
  lastDictation(): string | null;
  dictateDown(): void;
  dictateUp(): void;
  /** Esc; the machine registers it itself while recording or transcribing. Exposed for tests and the test hook. */
  escape(): void;
  /** The system is going to sleep. */
  suspend(): void;
  /** The session was locked. */
  lock(): void;
  /** Unsubscribes from the recorder. Does not end a running dictation. */
  dispose(): void;
}
