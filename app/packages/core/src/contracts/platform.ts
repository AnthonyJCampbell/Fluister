// SPEC §3.3, Platform: one implementation per OS, plus a fake. Frozen after S3.
import type {
  ForegroundTarget,
  HotkeyId,
  KeyCombo,
  PasteError,
  PasteMethod,
  PasteOptions,
  PermissionKind,
  PermissionStatus,
  Result,
} from './types';

export interface Platform {
  os: 'windows' | 'mac';
  hotkeys: {
    /** keyUp false: hold mode is unavailable and the UI offers toggle only. */
    capabilities(): { keyUp: boolean; detectsConflicts: boolean };
    /** A registered shortcut is consumed: the focused app never receives it. */
    register(
      id: HotkeyId,
      combo: KeyCombo,
      on: { down(): void; up(): void },
    ): Result<void, 'in_use' | 'invalid' | 'permission'>;
    unregister(id: HotkeyId): void;
    unregisterAll(): void;
  };
  focus: { foregroundTarget(): Promise<ForegroundTarget | null>; isSessionLocked(): Promise<boolean> };
  paste: {
    methods(): PasteMethod[];
    /** Decides copy-or-paste itself (§4.7); returns an error instead of pasting when unsafe. Never throws. */
    deliver(text: string, options: PasteOptions): Promise<Result<void, PasteError>>;
    /** clipboardHistory: as in PasteOptions; default true (D25). */
    copy(text: string, options?: { clipboardHistory: boolean }): Promise<Result<void, 'clipboard_busy'>>;
  };
  permissions: {
    status(kind: PermissionKind): Promise<PermissionStatus>;
    request(kind: PermissionKind): Promise<PermissionStatus>;
    openSettings(kind: PermissionKind): void;
  };
  startup: { get(): Promise<boolean>; set(enabled: boolean): Promise<Result<void, 'failed'>> };
}
