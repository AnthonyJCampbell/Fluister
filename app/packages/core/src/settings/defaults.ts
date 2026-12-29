// SPEC §4.10 defaults, and the fixed parameters of §4.1, §4.2 and §4.4.2. Not frozen: S1a may change
// `speech.model`, `speech.liveSegments` and the live-segmentation parameters; S1b may change `shortcut.combo`
// (AGENTS.md §5). The values marked TBD are S3's placeholders.
import type { KeyCombo } from '../contracts/types';
import type { Settings } from '../contracts/settings';

export const defaultSettings: Settings = {
  shortcut: {
    combo: { mods: ['ctrl', 'shift'], key: 'Space' }, // TBD(S1b)
    mode: 'toggle',
    tapThresholdMs: 300,
    pasteLast: null,
    cycleLanguage: null,
  },
  audio: { deviceId: null, deviceLabel: null, vad: true },
  speech: {
    language: 'en',
    autoFallback: 'en',
    model: 'parakeet-tdt-0.6b-v3-int8', // S1a's bench picked this too (D27; Anthony confirms)
    quality: 'fast',
    // S1a: Parakeet takes 1.6 s on nl-30s with live segmentation on, 2.4 s off. The 1.6 s counts about 1.3 s of
    // trailing silence in that recording; a prompt release gives about 2.0-2.4 s (open point, REPORT §0a).
    liveSegments: true,
  },
  text: {
    format: true,
    spokenCommands: true,
    trailingSpace: true,
    spokenPunctuation: false,
    tidy: true,
    paragraphs: true,
    numbers: true,
    words: [],
  },
  paste: { method: 'clipboard', restoreDelayMs: 500, clipboardHistory: true },
  history: { limit: 100 },
  overlay: { position: 'bottomCenter' },
  sounds: true,
  launchAtLogin: false,
  firstRunDone: false,
  closeHintShown: false,
};

/** §3.3: `cancel` is always plain Esc, registered only while recording or transcribing. */
export const CANCEL_COMBO: KeyCombo = { mods: [], key: 'Escape' };

/** §4.1 and §4.2 timing. */
export const DICTATION_TIMING = {
  /** A second toggle press within this time is key bounce and ignored. */
  bounceMs: 250,
  /** No audio frame within this time after start → `mic_not_responding`. */
  firstFrameTimeoutMs: 2000,
  /** Silence stop (D34): recording stops by itself once nothing has been heard as speech for this long. */
  silenceStopMs: 3 * 60_000,
  /** How often the machine reads `transcriber.lastSpeechAt()` for the silence stop. */
  silenceCheckMs: 5000,
  /** Key-up polling while recording in hold mode (Windows). */
  keyUpPollMs: 30,
  /** Overlay display times (§4.1, §5.2). */
  doneShowMs: 1500,
  copiedShowMs: 6000,
  hintShowMs: 2000,
  errorShowMs: 6000,
} as const;

/** §4.4.2 pipeline parameters (S30 reads these). */
export const PIPELINE = {
  /** Speech regions are padded by this much on each side. */
  vadPaddingMs: 200,
  /** Live segmentation: cut when a pause of at least this length… */
  livePauseMs: 500,
  /** …follows at least this much speech. D39: 3 s cut people who think aloud in the middle of a sentence. */
  liveMinSpeechMs: 6000,
  /** A segment never exceeds this. */
  maxSegmentMs: 28_000,
  /** With no pause by the cap, cut at the quietest window of this length… */
  quietWindowMs: 100,
  /** …within the last this-many ms of the segment. */
  quietSearchMs: 3000,
  /** Silences inside a segment longer than this are shortened to it before the engine hears them (D39). */
  maxSilenceMs: 1000,
  /** Pre-check: peak below this for the whole recording → `no_speech`. */
  silencePeakDbfs: -50,
  /** Pre-check: less speech than this → `no_speech`. */
  minSpeechMs: 250,
  /** Per-segment timeout: base + factor × RTF × segment length. */
  segmentTimeoutBaseMs: 30_000,
  segmentTimeoutRtfFactor: 3,
  /** RTF when app/models/measured.json has none. */
  unknownRtf: 1,
  /** Abort after this long without progress, where the engine reports progress. */
  noProgressTimeoutMs: 60_000,
  /** Forecast above this at release → `long_forecast`. */
  longForecastMs: 5 * 60_000,
} as const;

/** §4.5 rule 4: hallucination phrases count only when speech (or audio) was shorter than this. */
export const FILTER_SHORT_SPEECH_MS = 1500;
