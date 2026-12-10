// Every IPC domain (SPEC §3.3), merged. Each slice adds channels to its own domain file only:
// dictation (S16), overlay (S17), recorder (S14), settings, shortcut and app (S18), models (S20), history (S22).
import { appChannels } from './app';
import type { ChannelMap } from './channel';
import { dictationChannels } from './dictation';
import { historyChannels } from './history';
import { modelsChannels } from './models';
import { overlayChannels } from './overlay';
import { recorderChannels } from './recorder';
import { settingsChannels } from './settings';
import { shortcutChannels } from './shortcut';

export const domains = {
  dictation: dictationChannels,
  overlay: overlayChannels,
  recorder: recorderChannels,
  settings: settingsChannels,
  shortcut: shortcutChannels,
  app: appChannels,
  models: modelsChannels,
  history: historyChannels,
} as const satisfies Record<string, ChannelMap>;

export type Domain = keyof typeof domains;

/** The slice that owns each domain (§3.3). */
export const domainOwners: Record<Domain, string> = {
  dictation: 'S16',
  overlay: 'S17',
  recorder: 'S14',
  settings: 'S18',
  shortcut: 'S18',
  app: 'S18',
  models: 'S20',
  history: 'S22',
};

export * from './channel';
export { appChannels, dictationChannels, historyChannels, modelsChannels, overlayChannels, recorderChannels };
export { settingsChannels, shortcutChannels };
