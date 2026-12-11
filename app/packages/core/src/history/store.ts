// HistoryStore (SPEC §4.8): entries encrypted with the Crypto port, one file, written atomically. Without encryption
// history stays in memory only. Limit 0 keeps nothing and no file exists.
import { z } from 'zod';
import type { HistoryEntry, HistoryLimit } from '../contracts/history';
import { FileError, type Crypto, type FileStore } from '../contracts/ports';
import type { HistoryStore } from '../contracts/stores';
import type { Result } from '../contracts/types';

/** Relative to the FileStore root, which the composition root points at `<userData>/v2` (§3.6). */
export const HISTORY_FILE = 'history.bin';
const HISTORY_VERSION = 1;

type WriteError = 'disk_full' | 'io';

const entrySchema: z.ZodType<HistoryEntry> = z.strictObject({
  id: z.string().min(1),
  time: z.number(),
  text: z.string(),
  durationMs: z.number(),
  language: z.string(),
  model: z.string(),
  outcome: z.enum(['pasted', 'copied']),
});
const fileSchema = z.object({ version: z.literal(HISTORY_VERSION), entries: z.array(z.unknown()) });

export class FileHistoryStore implements HistoryStore {
  private entries: HistoryEntry[] = [];
  private encrypted = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly files: FileStore,
    private readonly crypto: Crypto,
    private limit: HistoryLimit = 100,
  ) {}

  async load(): Promise<void> {
    this.entries = [];
    this.encrypted = await this.crypto.available().catch(() => false);
    await this.removeTempFiles();
    if (this.limit === 0) {
      await this.files.remove(HISTORY_FILE).catch(() => undefined);
      return;
    }
    if (!this.encrypted) return;
    try {
      const bytes = await this.files.read(HISTORY_FILE);
      if (bytes === null) return;
      const file = fileSchema.parse(JSON.parse(await this.crypto.decrypt(bytes)));
      const valid: HistoryEntry[] = [];
      for (const raw of file.entries) {
        const entry = entrySchema.safeParse(raw);
        if (entry.success) valid.push(entry.data);
      }
      this.entries = valid.slice(0, this.limit);
    } catch {
      // Unreadable (another user's key, damaged file): start empty; the next write replaces it.
      this.entries = [];
    }
  }

  /** Leftovers of an interrupted atomic write (`history.bin.tmp-*`); best effort. */
  private async removeTempFiles(): Promise<void> {
    try {
      for (const name of await this.files.list('')) {
        if (name.startsWith(`${HISTORY_FILE}.tmp-`)) await this.files.remove(name).catch(() => undefined);
      }
    } catch {
      // Nothing more to do; the next load tries again.
    }
  }

  available(): boolean {
    return this.encrypted;
  }

  list(): HistoryEntry[] {
    return structuredClone(this.entries);
  }

  add(entry: HistoryEntry): Promise<Result<void, WriteError>> {
    return this.enqueue(() => {
      if (this.limit === 0) return Promise.resolve({ ok: true, value: undefined });
      return this.commit([structuredClone(entry), ...this.entries.filter((e) => e.id !== entry.id)]);
    });
  }

  remove(id: string): Promise<Result<void, WriteError>> {
    return this.enqueue(() => this.commit(this.entries.filter((e) => e.id !== id)));
  }

  clear(): Promise<Result<void, WriteError>> {
    return this.enqueue(() => this.commit([]));
  }

  setLimit(limit: HistoryLimit): Promise<Result<void, WriteError>> {
    return this.enqueue(() => {
      return this.commit(this.entries, limit);
    });
  }

  private enqueue(op: () => Promise<Result<void, WriteError>>): Promise<Result<void, WriteError>> {
    const run = this.queue.then(op);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** State (entries, limit) changes only after the write or remove succeeded. */
  private async commit(next: HistoryEntry[], limit: HistoryLimit = this.limit): Promise<Result<void, WriteError>> {
    const trimmed = next.slice(0, limit);
    if (limit === 0) {
      try {
        await this.files.remove(HISTORY_FILE);
      } catch (e) {
        return { ok: false, error: e instanceof FileError ? e.code : 'io' };
      }
      this.entries = [];
      this.limit = limit;
      await this.removeTempFiles();
      return { ok: true, value: undefined };
    }
    if (this.encrypted) {
      try {
        const blob = await this.crypto.encrypt(JSON.stringify({ version: HISTORY_VERSION, entries: trimmed }));
        await this.files.writeAtomic(HISTORY_FILE, blob);
      } catch (e) {
        return { ok: false, error: e instanceof FileError ? e.code : 'io' };
      }
    }
    this.entries = trimmed;
    this.limit = limit;
    return { ok: true, value: undefined };
  }
}
