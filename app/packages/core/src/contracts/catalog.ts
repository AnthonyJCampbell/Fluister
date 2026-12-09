// SPEC §4.9: a catalogue entry (app/models/catalog.json, written by `npm run pin:models`). Frozen after S3.

export interface CatalogFile {
  /** File name inside the model's folder. */
  name: string;
  /** Pinned https URL (Hugging Face: /resolve/<commit>/…). */
  url: string;
  /** 64 lowercase hex characters, computed by pin:models, never typed by hand. */
  sha256: string;
  /** Bytes. */
  size: number;
}

export interface CatalogEntry {
  /** Catalogue id, e.g. 'base-q5_1'; `speech.model` holds one of these. */
  id: string;
  /** 'vad' is the Silero model the pipeline uses with every engine. */
  engine: 'whisper' | 'parakeet' | 'vad';
  /** Display name. */
  name: string;
  /** Several files for Parakeet (encoder, decoder, joiner, tokens). */
  files: CatalogFile[];
  /** Large models are hidden behind "Show all models". */
  large: boolean;
}
