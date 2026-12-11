// SPEC §3.3, shared types. Frozen after S3: only a `spec`-labelled pull request may change this file.

/** The result of an operation that can fail in an expected way. Expected failures never throw. */
export type Result<T, E extends string> = { ok: true; value: T } | { ok: false; error: E };
export type Modifier = 'ctrl' | 'alt' | 'shift' | 'meta';
/** key = KeyboardEvent.code, e.g. 'Space', 'KeyD', 'F13'. */
export interface KeyCombo {
  mods: Modifier[];
  key: string;
}
export type Language = 'en' | 'nl' | 'auto';
export type HotkeyId = 'dictate' | 'cancel' | 'pasteLast' | 'cycleLanguage';
export type PasteMethod = 'clipboard' | 'shiftInsert' | 'type' | 'copyOnly';
/** Opaque; never logged. */
export interface ForegroundTarget {
  handle: string;
  elevated: boolean | 'unknown';
}
export interface PasteOptions {
  method: PasteMethod;
  restoreDelayMs: number;
  expectedTarget: ForegroundTarget | null;
  /** Whether the dictated text may appear in the local Windows clipboard history (Win+V); default true (D25). */
  clipboardHistory?: boolean;
}
export type PasteError =
  | 'target_changed'
  | 'target_elevated'
  | 'no_target'
  | 'session_locked'
  | 'modifiers_held'
  | 'inject_failed'
  | 'unsupported';
export type PermissionKind = 'microphone' | 'accessibility' | 'inputMonitoring';
export type PermissionStatus = 'granted' | 'denied' | 'unknown' | 'not_needed';
