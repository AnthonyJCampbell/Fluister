// Drops auto-repeat key-downs (SPEC §4.2: "Repeated key-downs while held (auto-repeat) are dropped").
// S1b measured that Electron's globalShortcut fires again for every repeat while a combo is held. D24 rules out a
// key-up poller, so repeats are recognised by timing instead, against the user's own keyboard settings:
// the first repeat comes `delayMs` after the press, later ones every `periodMs`. A key-down that arrives within that
// time (plus a margin for message delivery) of the previous key-down of the same shortcut is a repeat.
// Cost: a genuine second press sooner than delay + margin after the first (650 ms with Windows' defaults) is
// dropped too; in toggle mode that is a dictation shorter than that.
import type { RepeatTiming } from '../win32/keyboard';

/** Slack for WM_HOTKEY delivery and timer jitter. */
export const DELAY_MARGIN_MS = 150;
export const PERIOD_MARGIN_MS = 100;

export class RepeatFilter {
  private readonly last = new Map<string, { at: number; repeating: boolean }>();

  constructor(
    private readonly timing: () => RepeatTiming,
    private readonly now: () => number,
  ) {}

  /** True for a new press, false for an auto-repeat of the previous one. */
  accept(key: string): boolean {
    const at = this.now();
    const prev = this.last.get(key);
    if (prev !== undefined) {
      const t = this.timing();
      const window = prev.repeating ? t.periodMs + PERIOD_MARGIN_MS : t.delayMs + DELAY_MARGIN_MS;
      if (at - prev.at <= window) {
        this.last.set(key, { at, repeating: true });
        return false;
      }
    }
    this.last.set(key, { at, repeating: false });
    return true;
  }

  reset(key: string): void {
    this.last.delete(key);
  }
}
