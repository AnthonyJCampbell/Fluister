// SPEC §3.3 names these stores; their behaviour is §4.10 (settings), §4.8 (history) and §4.9 (models).
// Implemented in core by S5 (settings, history) and S9 (models) on top of FileStore, Crypto, Hasher and Http.
// None of their methods throws: expected failures are Results. Frozen after S3.
import type { CatalogEntry } from './catalog';
import type { InstalledModel } from './engine';
import type { HistoryEntry, HistoryLimit } from './history';
import type { Settings, SettingsPatch } from './settings';
import type { Result } from './types';

/** What `SettingsStore.load` found; the same fields as the `settings_loaded` log event (§6). */
export interface SettingsLoadInfo {
  /** The version of the file that was read (the current version when there was no file). */
  version: number;
  migrated: boolean;
  /** The file was unreadable: it was renamed to settings.corrupt-<time>.json and defaults are used. */
  corrupt: boolean;
  /** The file is from a newer version: defaults are used and the file is never overwritten. */
  newerVersion: boolean;
}

export interface SettingsStore {
  /** Reads, validates and migrates the file. Call once before get(). */
  load(): Promise<SettingsLoadInfo>;
  get(): Settings;
  /**
   * Validates and applies a change, then writes the file atomically. `invalid`: nothing changed.
   * After a newer-version load the change applies in memory only and the file is left alone.
   */
  update(patch: SettingsPatch): Promise<Result<Settings, 'invalid' | 'disk_full' | 'io'>>;
  /** Called after every successful update. Returns an unsubscribe function. */
  onChange(cb: (settings: Settings) => void): () => void;
}

export interface HistoryStore {
  /** Reads the encrypted file, if any. Call once before list(). */
  load(): Promise<void>;
  /** False when encryption is unavailable: history stays in memory only (`history_unavailable`). */
  available(): boolean;
  /** Newest first. */
  list(): HistoryEntry[];
  /** Adds an entry; the oldest entries beyond the limit drop. With limit 0 nothing is kept. */
  add(entry: HistoryEntry): Promise<Result<void, 'disk_full' | 'io'>>;
  remove(id: string): Promise<Result<void, 'disk_full' | 'io'>>;
  clear(): Promise<Result<void, 'disk_full' | 'io'>>;
  /** Trims to the new limit; 0 deletes the history file. */
  setLimit(limit: HistoryLimit): Promise<Result<void, 'disk_full' | 'io'>>;
}

export type DownloadError = 'unknown_model' | 'download_failed' | 'hash_mismatch' | 'disk_full' | 'cancelled';

export interface ModelStore {
  /** The pinned catalogue (speech models and the VAD model). */
  catalog(): CatalogEntry[];
  /** Installed speech models, built-in and downloaded. */
  installed(): Promise<InstalledModel[]>;
  /** Whether every file of a catalogue entry (speech or VAD) is present. */
  isInstalled(id: string): Promise<boolean>;
  /** Downloads every file of an entry to `.part`, verifies SHA-256, then renames. Cancel or failure leaves no file. */
  download(
    id: string,
    opts: { signal: AbortSignal; onProgress(fraction: number): void },
  ): Promise<Result<InstalledModel | null, DownloadError>>;
  /** Built-in models cannot be deleted. */
  remove(id: string): Promise<Result<void, 'built_in' | 'not_installed' | 'io'>>;
}
