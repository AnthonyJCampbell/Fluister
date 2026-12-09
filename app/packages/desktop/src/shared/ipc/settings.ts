// IPC domain `settings` (owner S18): read and change settings (§4.10), open a page (§5.4).
import { settingsPatchSchema, settingsSchema } from '@fluister/core/settings/schema';
import { z } from 'zod';
import { event, invoke, none, result } from './channel';

export const settingsPage = z.enum(['general', 'speech', 'microphone', 'text', 'models', 'history', 'about']);
export type SettingsPage = z.infer<typeof settingsPage>;

export const settingsChannels = {
  get: invoke('settings:get', none, settingsSchema),
  /** The store validates the result again (applySettingsPatch). */
  update: invoke('settings:update', settingsPatchSchema, result(settingsSchema, ['invalid', 'disk_full', 'io'])),
  /** After every change, to every window that shows settings. */
  changed: event('settings:changed', settingsSchema),
  /** Main asks the settings window to show a page ("an error that needs a setting opens the matching page"). */
  navigate: event('settings:navigate', z.strictObject({ page: settingsPage })),
} as const;
