// SettingsStore (SPEC §4.10): settings.json with a `version` field, written atomically, a migration per version.
// Unreadable → renamed to settings.corrupt-<time>.json and defaults used. A newer file is never overwritten.
import { FileError, type Clock, type FileStore } from '../contracts/ports';
import type { Settings, SettingsPatch } from '../contracts/settings';
import type { SettingsLoadInfo, SettingsStore } from '../contracts/stores';
import type { Result } from '../contracts/types';
import { defaultSettings } from './defaults';
import { migrate, migrations as realMigrations, type Migration, type RawSettings } from './migrations/index';
import { applySettingsPatch, SETTINGS_VERSION, settingsSchema } from './schema';

/** Relative to the FileStore root, which the composition root points at `<userData>/v2` (§3.6). */
export const SETTINGS_FILE = 'settings.json';

export interface FileSettingsStoreOptions {
  /** For tests: the version this build writes, and its migrations. */
  version?: number;
  migrations?: Readonly<Record<number, Migration>>;
}

type WriteError = 'disk_full' | 'io';

export class FileSettingsStore implements SettingsStore {
  private current: Settings = structuredClone(defaultSettings);
  private readonly listeners = new Set<(s: Settings) => void>();
  /** After a newer-version load: changes stay in memory and the file is never touched. */
  private readOnly = false;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly version: number;
  private readonly steps: Readonly<Record<number, Migration>>;

  constructor(
    private readonly files: FileStore,
    private readonly clock: Clock,
    options: FileSettingsStoreOptions = {},
  ) {
    this.version = options.version ?? SETTINGS_VERSION;
    this.steps = options.migrations ?? realMigrations;
  }

  async load(): Promise<SettingsLoadInfo> {
    this.current = structuredClone(defaultSettings);
    this.readOnly = false;
    const info: SettingsLoadInfo = { version: this.version, migrated: false, corrupt: false, newerVersion: false };

    let bytes: Uint8Array | null;
    try {
      bytes = await this.files.read(SETTINGS_FILE);
    } catch {
      return this.setAside(info);
    }
    if (bytes === null) return info;

    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      return this.setAside(info);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return this.setAside(info);
    const { version, ...rest } = parsed as RawSettings;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return this.setAside(info);

    if (version > this.version) {
      this.readOnly = true;
      return { ...info, version, newerVersion: true };
    }
    const migrated = version < this.version;
    const raw = migrated ? migrate(rest, version, this.version, this.steps) : rest;
    const checked = raw === null ? null : settingsSchema.safeParse(raw);
    if (checked === null || !checked.success) return this.setAside({ ...info, version });
    this.current = checked.data;
    if (migrated) {
      // Best effort: if this fails the next successful update writes the new version.
      await this.write(this.current).catch(() => undefined);
    }
    return { ...info, version, migrated };
  }

  get(): Settings {
    return structuredClone(this.current);
  }

  update(patch: SettingsPatch): Promise<Result<Settings, 'invalid' | WriteError>> {
    const run = this.queue.then(() => this.apply(patch));
    this.queue = run.catch(() => undefined);
    return run;
  }

  onChange(cb: (settings: Settings) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private async apply(patch: SettingsPatch): Promise<Result<Settings, 'invalid' | WriteError>> {
    const next = applySettingsPatch(this.current, patch);
    if (next === null) return { ok: false, error: 'invalid' };
    if (!this.readOnly) {
      try {
        await this.write(next);
      } catch (e) {
        return { ok: false, error: e instanceof FileError ? e.code : 'io' };
      }
    }
    this.current = next;
    for (const cb of [...this.listeners]) {
      try {
        cb(structuredClone(next));
      } catch {
        // A failing listener must not fail the update or keep the other listeners from running.
      }
    }
    return { ok: true, value: structuredClone(next) };
  }

  private write(settings: Settings): Promise<void> {
    const text = JSON.stringify({ version: this.version, ...settings }, null, 2);
    return this.files.writeAtomic(SETTINGS_FILE, new TextEncoder().encode(text));
  }

  /** The file cannot be used: move it aside (best effort) and carry on with the defaults. */
  private async setAside(info: SettingsLoadInfo): Promise<SettingsLoadInfo> {
    this.current = structuredClone(defaultSettings);
    try {
      await this.files.rename(SETTINGS_FILE, `settings.corrupt-${this.clock.now()}.json`);
    } catch {
      // Nothing more to do: the defaults are in use and the next update overwrites the file.
    }
    return { ...info, corrupt: true };
  }
}
