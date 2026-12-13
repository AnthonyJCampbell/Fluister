// SPEC §5.7: user-facing text for the tray (owner S16). Tooltip and menu of §5.1 and §5.3.
import type { StringTable } from './types';

export const tray = {
  tooltip: {
    idle: 'Fluister – ready',
    recording: 'Fluister – recording',
    writing: 'Fluister – writing',
    error: 'Fluister – something went wrong',
  },
  status: {
    idle: 'Ready',
    recording: 'Recording…',
    writing: 'Writing…',
    error: 'Something went wrong',
  },
  copyLast: 'Copy last dictation',
  language: 'Language',
  languages: { en: 'English', nl: 'Nederlands', auto: 'Auto' },
  model: 'Model',
  noModels: 'No models installed',
  history: 'History…',
  settings: 'Settings…',
  openLogFolder: 'Open log folder',
  quit: 'Quit Fluister',
} as const satisfies StringTable;
