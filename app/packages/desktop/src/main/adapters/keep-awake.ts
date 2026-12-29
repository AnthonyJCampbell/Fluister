// SPEC §4.1 "Staying awake" (D34): while recording, Electron's powerSaveBlocker holds `prevent-display-sleep`, so
// Windows' idle timers neither sleep the laptop nor turn off and lock the screen mid-dictation; while transcribing and
// delivering it holds `prevent-app-suspension`; in idle nothing is held. Closing the lid or choosing Sleep still
// suspends. The blocker is injected (Electron's in the real app, a fake in tests), so this file stays Electron-free.
import type { Logger } from '@fluister/core/contracts/ports';
import type { DictationState } from '@fluister/core/dictation/index';

export type KeepAwakeMode = 'prevent-display-sleep' | 'prevent-app-suspension';

/** The part of Electron's `powerSaveBlocker` this uses. */
export interface PowerSaveBlockerLike {
  start(type: KeepAwakeMode): number;
  stop(id: number): void;
}

export interface KeepAwake {
  /** Holds a blocker in this mode (replacing any other), or releases it (null). Never throws. */
  hold(mode: KeepAwakeMode | null): void;
}

/** Which blocker a dictation state needs. */
export function keepAwakeMode(state: DictationState): KeepAwakeMode | null {
  if (state === 'recording') return 'prevent-display-sleep';
  if (state === 'transcribing' || state === 'delivering') return 'prevent-app-suspension';
  return null;
}

export function createKeepAwake(blocker: PowerSaveBlockerLike, logger: Pick<Logger, 'error'>): KeepAwake {
  let held: { id: number; mode: KeepAwakeMode } | null = null;
  return {
    hold(mode) {
      if ((held?.mode ?? null) === mode) return;
      const previous = held;
      held = null;
      // The new one first, so the machine is never unguarded between two modes.
      if (mode !== null) {
        try {
          held = { id: blocker.start(mode), mode };
        } catch (err) {
          logger.error('internal', err);
        }
      }
      if (previous !== null) {
        try {
          blocker.stop(previous.id);
        } catch (err) {
          logger.error('internal', err);
        }
      }
    },
  };
}
