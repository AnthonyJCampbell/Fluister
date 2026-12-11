// SPEC §6: fluister.log, rotated at 5 MB, three files kept including the current one.
// Files: fluister.log (current), fluister.1.log, fluister.2.log (oldest). Writes are serialised and never throw.
import type { FileStore } from '../contracts/ports';

export type LogFiles = Pick<FileStore, 'append' | 'size' | 'remove' | 'rename'>;

export const LOG_FILE = 'fluister.log';
export const MAX_LOG_BYTES = 5 * 1024 * 1024;
export const KEPT_FILES = 3;
const ROTATING_FILE = 'fluister.rotating.log';
const RETRY_AFTER_LINES = 100;

export function rotatedName(i: number): string {
  return i === 0 ? LOG_FILE : `fluister.${i}.log`;
}

export class RotatingLogWriter {
  private chain: Promise<void> = Promise.resolve();
  private size: number | null = null;
  /** Lines lost to a failed write (logging must never throw into the app). */
  dropped = 0;
  /** Lines to write before the next rotation attempt after a failed one. */
  private holdOff = 0;
  private readonly encoder = new TextEncoder();

  constructor(
    private readonly files: LogFiles,
    private readonly maxBytes: number = MAX_LOG_BYTES,
  ) {}

  write(line: string): void {
    this.chain = this.chain.then(() => this.writeNow(line)).catch(() => undefined);
  }

  flush(): Promise<void> {
    return this.chain;
  }

  private async writeNow(line: string): Promise<void> {
    try {
      const data = this.encoder.encode(`${line}\n`);
      if (this.size === null) this.size = (await this.files.size(LOG_FILE)) ?? 0;
      if (this.size > 0 && this.size + data.length > this.maxBytes) {
        if (this.holdOff > 0) {
          this.holdOff -= 1;
        } else {
          try {
            await this.rotate();
            this.size = 0;
          } catch {
            // Keep writing to the current file and try again after a while, not on every line.
            this.holdOff = RETRY_AFTER_LINES;
          }
        }
      }
      await this.files.append(LOG_FILE, data);
      this.size += data.length;
    } catch {
      this.dropped += 1;
      this.size = null;
    }
  }

  /**
   * The current file is moved aside first; nothing is removed before that has succeeded. Every later step can be
   * repeated, so a rotation that failed half way is finished by the next attempt.
   */
  private async rotate(): Promise<void> {
    if ((await this.files.size(ROTATING_FILE)) === null) await this.files.rename(LOG_FILE, ROTATING_FILE);
    await this.files.remove(rotatedName(KEPT_FILES - 1));
    for (let i = KEPT_FILES - 2; i >= 1; i--) {
      if ((await this.files.size(rotatedName(i))) !== null) await this.files.rename(rotatedName(i), rotatedName(i + 1));
    }
    await this.files.rename(ROTATING_FILE, rotatedName(1));
  }
}
