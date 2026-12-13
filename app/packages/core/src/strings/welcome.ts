// SPEC §5.7: user-facing text for the welcome (owner S19).
import type { StringTable } from './types';

export const welcome = {
  windowTitle: 'Welcome to Fluister',
  title: 'Welcome to Fluister',
  description: 'Dictate in any app. Everything stays on this computer.',
  language: 'Language',
  languageHelp: 'The language you speak. You can change it later in Settings.',
  languageEn: 'English',
  languageNl: 'Nederlands',
  languageAuto: 'Automatic',
  shortcut: 'Shortcut',
  shortcutHelp: 'Press it once to start and once more to stop.',
  change: 'Change',
  cancelCapture: 'Cancel',
  capturing: 'Press the new shortcut…',
  capturingHelp: 'Hold one or more modifier keys and press one other key. Esc cancels.',
  practice: 'Try it here',
  practiceHelp: 'Click in the box, press the shortcut and say something. Your words appear here.',
  practicePlaceholder: 'Your dictated text appears here.',
  launchAtLogin: 'Start Fluister when I sign in',
  done: 'Done',
  saveFailed: "Couldn't save that. Try again.",
} as const satisfies StringTable;
