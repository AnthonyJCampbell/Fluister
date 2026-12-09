// SPEC §4.8: a history entry. Frozen after S3.

export interface HistoryEntry {
  id: string;
  /** Milliseconds since the epoch, from the injected Clock. */
  time: number;
  text: string;
  durationMs: number;
  /** The language the text was written in (en, nl or what the engine detected). */
  language: string;
  /** Catalogue id of the model that wrote it. */
  model: string;
  outcome: 'pasted' | 'copied';
}

/** §4.10 `history.limit`. */
export type HistoryLimit = 0 | 100 | 500;
