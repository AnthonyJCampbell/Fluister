// What the Windows paste code needs from the system (SPEC §4.7). The real ports are in system.ts; deliver.test.ts uses
// fakes. Focus, session-lock and modifier checks are injected (§3.3): S16 wires S12's real ones.
import type { ForegroundTarget, Logger } from '@fluister/core/contracts/index';

/** One clipboard format and its data. Text written by Fluister is a string; snapshot data is raw bytes. */
export interface ClipboardEntry {
  type: string;
  data: string | Uint8Array;
}

export interface ClipboardPort {
  /** Reads the formats in `types` that are on the clipboard. The data stays in memory only (rule §2.2). */
  read(types: readonly string[]): Promise<ClipboardEntry[]>;
  /** Replaces the clipboard's content with `entries` in one atomic write. Rejects if the clipboard is busy. */
  write(entries: readonly ClipboardEntry[]): Promise<void>;
  /** `GetClipboardSequenceNumber`: changes on every write by anyone. */
  sequenceNumber(): number;
}

export type KeyChord = 'ctrlV' | 'shiftInsert';

export interface KeySender {
  /** Sends the chord with `SendInput`. True if every key event was inserted (not whether the target took them). */
  send(chord: KeyChord): boolean;
  /** Types `text` with `SendInput` and `KEYEVENTF_UNICODE` (a line break goes out as Enter). Never touches the clipboard. Absent: `type` fails with inject_failed. */
  typeText?(text: string): boolean;
}

export interface PasteChecks {
  foregroundTarget(): Promise<ForegroundTarget | null>;
  isSessionLocked(): Promise<boolean>;
  /** Whether Ctrl, Alt, Shift or Win is physically down right now (S12). */
  anyModifierDown(): boolean;
  /** Whether Fluister itself runs elevated. */
  selfElevated(): boolean;
}

export interface WindowsPasteDeps {
  clipboard: ClipboardPort;
  keys: KeySender;
  checks: PasteChecks;
  logger: Logger;
  /** Defaults to a real timer; tests pass their own. */
  sleep?(ms: number): Promise<void>;
  /** Milliseconds, monotonic. Defaults to performance.now(). */
  now?(): number;
}
