// SPEC §4.10: the Settings type. Defaults live in settings/defaults.ts (not frozen); the zod schema in
// settings/schema.ts. This type is frozen after S3.
import type { KeyCombo, Language, PasteMethod } from './types';

/** One line of the personal word list: when Fluister hears `heard`, it writes `write`. */
export interface WordEntry {
  /** May be empty: then only the capitals and spacing of `write` are fixed. */
  heard: string;
  write: string;
}

export interface Settings {
  shortcut: {
    combo: KeyCombo;
    mode: 'toggle' | 'hold';
    /** 150–1000; hold mode only. */
    tapThresholdMs: number;
    /** S25. */
    pasteLast: KeyCombo | null;
    /** S25. */
    cycleLanguage: KeyCombo | null;
  };
  audio: {
    deviceId: string | null;
    deviceLabel: string | null;
    /** Silence filtering; live segmentation needs it. */
    vad: boolean;
  };
  speech: {
    language: Language;
    autoFallback: 'en' | 'nl';
    /** Catalogue id. */
    model: string;
    /** Whisper only. */
    quality: 'fast' | 'accurate';
    /** Transcribe while speaking (§4.4.2). */
    liveSegments: boolean;
  };
  text: {
    format: boolean;
    spokenCommands: boolean;
    trailingSpace: boolean;
    spokenPunctuation: boolean;
    /** Leave out fillers and repeated words, and repair the text around cuts (D39). */
    tidy: boolean;
    /** A new paragraph after a long pause (D39). */
    paragraphs: boolean;
    /** Spoken numbers as digits (D39). */
    numbers: boolean;
    /** The personal word list (D39). */
    words: WordEntry[];
  };
  paste: {
    method: PasteMethod;
    /** 100–2000. */
    restoreDelayMs: number;
    /** Keep dictations in the local Windows clipboard history (Win+V); never the cloud (D25). */
    clipboardHistory: boolean;
  };
  history: { limit: 0 | 100 | 500 };
  overlay: { position: 'bottomCenter' | 'nearPointer' | 'off' };
  sounds: boolean;
  launchAtLogin: boolean;
  firstRunDone: boolean;
  /** Set after the first `still_running` notification. */
  closeHintShown: boolean;
}

/** A change to some settings: any top-level key, with groups changed key by key. */
export type SettingsPatch = {
  [K in keyof Settings]?: Settings[K] extends KeyCombo | null
    ? Settings[K]
    : Settings[K] extends object
      ? Partial<Settings[K]>
      : Settings[K];
};
