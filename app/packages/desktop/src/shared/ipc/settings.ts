// IPC domain `settings` (owner S18): read and change settings (§4.10), open a page (§5.4), and what the Microphone
// page needs (device list, permission, live level). The renderer never opens the microphone itself (§3.7): main
// runs the meter through the recorder window and forwards peaks.
import { settingsPatchSchema, settingsSchema } from '@fluister/core/settings/schema';
import { z } from 'zod';
import { event, invoke, none, result, send } from './channel';

export const settingsPage = z.enum(['general', 'speech', 'microphone', 'text', 'models', 'history', 'about']);
export type SettingsPage = z.infer<typeof settingsPage>;

export const microphoneDevice = z.strictObject({ id: z.string().max(512), label: z.string().max(512) });

export const settingsChannels = {
  get: invoke('settings:get', none, settingsSchema),
  /** The store validates the result again (applySettingsPatch). */
  update: invoke('settings:update', settingsPatchSchema, result(settingsSchema, ['invalid', 'disk_full', 'io'])),
  /** After every change, to every window that shows settings. */
  changed: event('settings:changed', settingsSchema),
  /** Main asks the settings window to show a page ("an error that needs a setting opens the matching page"). */
  navigate: event('settings:navigate', z.strictObject({ page: settingsPage })),
  /** The page asks once per load; main answers with the page that was requested before it loaded, if any. */
  pendingPage: invoke('settings:pendingPage', none, settingsPage.nullable()),
  /** Microphones Windows lists now. */
  devices: invoke('settings:devices', none, z.array(microphoneDevice).max(64)),
  /** Whether Windows lets Fluister use the microphone. */
  micPermission: invoke('settings:micPermission', none, z.enum(['granted', 'denied', 'unknown', 'not_needed'])),
  /** The Microphone page is open: main starts the level meter. */
  meterStart: send('settings:meterStart', none),
  meterStop: send('settings:meterStop', none),
  /** Peak level in dBFS while the meter runs (at most 30 per second). */
  level: event('settings:level', z.strictObject({ peakDbfs: z.union([z.number().max(0), z.literal(-Infinity)]) })),
} as const;
