// SPEC §6: log event names and the fields allowed per event. Anything else is dropped by the Logger (S4).
// `ts`, `level` and `event` are added to every record by the Logger itself. Frozen after S3.

/** Fields every dictation event may carry (§6: "dictationId for dictation events"). */
const DICTATION = 'dictationId';

export const LOG_EVENT_FIELDS = {
  app_start: ['version', 'commit', 'os', 'arch', 'packaged', 'testHook'],
  engine_selftest: ['ok', 'cpuVariant', 'ms'],
  hotkey_registered: ['id', 'combo', 'error'],
  hotkey_failed: ['id', 'combo', 'error'],
  recording_started: [DICTATION, 'fallback'],
  recording_first_frame: [DICTATION, 'ms'],
  recording_stopped: [DICTATION, 'durationMs', 'peakDbfs', 'reason'],
  transcription_started: [DICTATION, 'engine', 'model', 'language', 'quality', 'liveSegments'],
  transcription_finished: [
    DICTATION,
    'ms',
    'rtf',
    'chars',
    'segmentsDropped',
    'detectedLanguage',
    'languageProbability',
    'speechMs',
    'rmsDbfs',
    'vadGainDb',
  ],
  /** restore = restored, skipped_changed, skipped_large or none. */
  delivery: [DICTATION, 'method', 'result', 'error', 'restore', 'waitModifiersMs'],
  download_started: ['model', 'bytes', 'ms', 'result'],
  download_finished: ['model', 'bytes', 'ms', 'result'],
  settings_loaded: ['version', 'migrated', 'corrupt', 'newerVersion'],
  power: ['onBattery', 'event'],
  segment_transcribed: [DICTATION, 'index', 'audioMs', 'ms', 'queueLength'],
  speech_host_restarted: [],
  /** Written by Logger.error: code, name and stack frames, never the message of a foreign error (rule §2.1). */
  error: [DICTATION, 'code', 'name', 'stack'],
} as const satisfies Record<string, readonly string[]>;

export type LogEvent = keyof typeof LOG_EVENT_FIELDS;
export const LOG_EVENTS = Object.keys(LOG_EVENT_FIELDS) as LogEvent[];
