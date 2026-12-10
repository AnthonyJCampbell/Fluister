// In-memory fakes of SettingsStore, HistoryStore and ModelStore. Each keeps its "disk" in a backing object that a
// test can share between two store instances, to check what survives a restart.
import { applySettingsPatch, SETTINGS_VERSION } from '../../settings/schema';
import { defaultSettings } from '../../settings/defaults';
import type { CatalogEntry } from '../catalog';
import type { InstalledModel } from '../engine';
import type { HistoryEntry, HistoryLimit } from '../history';
import type { Settings, SettingsPatch } from '../settings';
import type { DownloadError, HistoryStore, ModelStore, SettingsLoadInfo, SettingsStore } from '../stores';
import type { Result } from '../types';
import { sha256Hex } from './hasher';

type WriteError = 'disk_full' | 'io';

// ---- settings ----

export interface SettingsDisk {
  /** The saved settings, or null when there is no file. */
  saved: Settings | null;
  /** The file exists but cannot be read. */
  corrupt?: boolean;
  /** The file is from a newer version. */
  newerVersion?: boolean;
  /** Writes fail with this error. */
  failWrites?: WriteError;
  writes: number;
}

export const newSettingsDisk = (): SettingsDisk => ({ saved: null, writes: 0 });

export class FakeSettingsStore implements SettingsStore {
  private current: Settings = structuredClone(defaultSettings);
  private readonly listeners = new Set<(s: Settings) => void>();
  private readOnly = false;

  constructor(readonly disk: SettingsDisk = newSettingsDisk()) {}

  async load(): Promise<SettingsLoadInfo> {
    const info: SettingsLoadInfo = { version: SETTINGS_VERSION, migrated: false, corrupt: false, newerVersion: false };
    this.current = structuredClone(defaultSettings);
    if (this.disk.newerVersion === true) {
      this.readOnly = true;
      return { ...info, version: SETTINGS_VERSION + 1, newerVersion: true };
    }
    if (this.disk.corrupt === true) {
      this.disk.corrupt = false;
      this.disk.saved = null;
      return { ...info, corrupt: true };
    }
    if (this.disk.saved !== null) this.current = structuredClone(this.disk.saved);
    return info;
  }

  get(): Settings {
    return structuredClone(this.current);
  }

  async update(patch: SettingsPatch): Promise<Result<Settings, 'invalid' | WriteError>> {
    const next = applySettingsPatch(this.current, patch);
    if (next === null) return { ok: false, error: 'invalid' };
    if (!this.readOnly) {
      if (this.disk.failWrites !== undefined) return { ok: false, error: this.disk.failWrites };
      this.disk.saved = structuredClone(next);
      this.disk.writes++;
    }
    this.current = next;
    for (const cb of [...this.listeners]) cb(structuredClone(next));
    return { ok: true, value: structuredClone(next) };
  }

  onChange(cb: (settings: Settings) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}

// ---- history ----

export interface HistoryDisk {
  /** The saved entries (newest first), or null when there is no history file. */
  saved: HistoryEntry[] | null;
  /** False: encryption unavailable, nothing is ever saved. */
  encryption: boolean;
  failWrites?: WriteError;
}

export const newHistoryDisk = (encryption = true): HistoryDisk => ({ saved: null, encryption });

export class FakeHistoryStore implements HistoryStore {
  private entries: HistoryEntry[] = [];

  constructor(
    readonly disk: HistoryDisk = newHistoryDisk(),
    private limit: HistoryLimit = 100,
  ) {}

  async load(): Promise<void> {
    this.entries = this.disk.encryption && this.disk.saved !== null ? structuredClone(this.disk.saved) : [];
    this.entries = this.entries.slice(0, this.limit);
  }

  available(): boolean {
    return this.disk.encryption;
  }

  list(): HistoryEntry[] {
    return structuredClone(this.entries);
  }

  async add(entry: HistoryEntry): Promise<Result<void, WriteError>> {
    if (this.limit === 0) return { ok: true, value: undefined };
    return this.commit([structuredClone(entry), ...this.entries.filter((e) => e.id !== entry.id)]);
  }

  async remove(id: string): Promise<Result<void, WriteError>> {
    return this.commit(this.entries.filter((e) => e.id !== id));
  }

  async clear(): Promise<Result<void, WriteError>> {
    return this.commit([]);
  }

  async setLimit(limit: HistoryLimit): Promise<Result<void, WriteError>> {
    this.limit = limit;
    return this.commit(this.entries);
  }

  private commit(next: HistoryEntry[]): Result<void, WriteError> {
    const trimmed = next.slice(0, this.limit);
    if (this.disk.encryption) {
      if (this.limit === 0) {
        this.disk.saved = null; // §4.8: limit 0 means no history file exists
      } else {
        if (this.disk.failWrites !== undefined) return { ok: false, error: this.disk.failWrites };
        this.disk.saved = structuredClone(trimmed);
      }
    }
    this.entries = trimmed;
    return { ok: true, value: undefined };
  }
}

// ---- models ----

/** A small catalogue for tests: one built-in whisper model, one downloadable whisper model, Parakeet and VAD. */
export function fakeCatalog(): CatalogEntry[] {
  const file = (id: string, name: string) => {
    const body = fakeModelBytes(id, name);
    return { name, url: `https://example.invalid/${id}/${name}`, sha256: sha256Hex(body), size: body.length };
  };
  return [
    {
      id: 'base-q5_1',
      engine: 'whisper',
      name: 'Base',
      files: [file('base-q5_1', 'ggml-base-q5_1.bin')],
      large: false,
    },
    {
      id: 'small-q5_1',
      engine: 'whisper',
      name: 'Small',
      files: [file('small-q5_1', 'ggml-small-q5_1.bin')],
      large: false,
    },
    {
      id: 'parakeet-tdt-0.6b-v3-int8',
      engine: 'parakeet',
      name: 'Parakeet V3',
      files: ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'].map((n) =>
        file('parakeet-tdt-0.6b-v3-int8', n),
      ),
      large: false,
    },
    {
      id: 'silero-vad',
      engine: 'vad',
      name: 'Silero VAD',
      files: [file('silero-vad', 'silero_vad.onnx')],
      large: false,
    },
  ];
}

/** The bytes a fake catalogue file holds (its sha256 is in fakeCatalog()). */
export function fakeModelBytes(id: string, name: string): Uint8Array {
  return new TextEncoder().encode(`fake model ${id}/${name}`);
}

export interface ModelDisk {
  /** Ids of downloaded entries. */
  downloaded: Set<string>;
  /** How the next download of an id ends (default ok). */
  outcome: Map<string, 'ok' | 'download_failed' | 'hash_mismatch' | 'disk_full'>;
}

export const newModelDisk = (): ModelDisk => ({ downloaded: new Set(), outcome: new Map() });

export class FakeModelStore implements ModelStore {
  constructor(
    private readonly entries: CatalogEntry[] = fakeCatalog(),
    private readonly builtIn: ReadonlySet<string> = new Set(['base-q5_1', 'silero-vad']),
    readonly disk: ModelDisk = newModelDisk(),
  ) {}

  catalog(): CatalogEntry[] {
    return structuredClone(this.entries);
  }

  async installed(): Promise<InstalledModel[]> {
    return this.entries.flatMap((e) => {
      const m = this.toInstalled(e);
      return m !== null && this.has(e.id) ? [m] : [];
    });
  }

  async isInstalled(id: string): Promise<boolean> {
    return this.has(id);
  }

  async download(
    id: string,
    opts: { signal: AbortSignal; onProgress(fraction: number): void },
  ): Promise<Result<InstalledModel | null, DownloadError>> {
    const entry = this.entries.find((e) => e.id === id);
    if (entry === undefined) return { ok: false, error: 'unknown_model' };
    if (this.has(id)) return { ok: true, value: this.toInstalled(entry) };
    const files = entry.files.length;
    for (let i = 0; i < files; i++) {
      await Promise.resolve();
      if (opts.signal.aborted) return { ok: false, error: 'cancelled' };
      opts.onProgress((i + 1) / files);
    }
    const outcome = this.disk.outcome.get(id) ?? 'ok';
    if (outcome !== 'ok') return { ok: false, error: outcome };
    this.disk.downloaded.add(id);
    return { ok: true, value: this.toInstalled(entry) };
  }

  async remove(id: string): Promise<Result<void, 'built_in' | 'not_installed' | 'io'>> {
    if (this.builtIn.has(id)) return { ok: false, error: 'built_in' };
    if (!this.disk.downloaded.delete(id)) return { ok: false, error: 'not_installed' };
    return { ok: true, value: undefined };
  }

  private has(id: string): boolean {
    return this.builtIn.has(id) || this.disk.downloaded.has(id);
  }

  private toInstalled(e: CatalogEntry): InstalledModel | null {
    if (e.engine === 'vad') return null;
    const root = this.builtIn.has(e.id) ? 'builtin' : 'downloaded';
    return {
      id: e.id,
      engine: e.engine,
      files: e.files.map((f) => `${root}/${e.id}/${f.name}`),
      builtIn: this.builtIn.has(e.id),
    };
  }
}
