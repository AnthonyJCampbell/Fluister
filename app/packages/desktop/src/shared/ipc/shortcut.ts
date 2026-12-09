// IPC domain `shortcut` (owner S18): shortcut capture and changes (§3.3 rules, §4.2). Capture reads DOM
// KeyboardEvent.code in the renderer; main unregisters all shortcuts while capturing and re-registers afterwards.
import { keyComboSchema } from '@fluister/core/settings/schema';
import { z } from 'zod';
import { invoke, none, result } from './channel';

/** The ids a user can set (cancel is always plain Esc). */
export const settableHotkeyId = z.enum(['dictate', 'pasteLast', 'cycleLanguage']);

export const shortcutChannels = {
  capabilities: invoke(
    'shortcut:capabilities',
    none,
    z.strictObject({ keyUp: z.boolean(), detectsConflicts: z.boolean() }),
  ),
  beginCapture: invoke('shortcut:beginCapture', none, none),
  endCapture: invoke('shortcut:endCapture', none, none),
  /** Registers the combo and saves it; null clears pasteLast or cycleLanguage. */
  set: invoke(
    'shortcut:set',
    z.strictObject({ id: settableHotkeyId, combo: keyComboSchema.nullable() }),
    result(none, ['in_use', 'invalid', 'permission']),
  ),
} as const;
