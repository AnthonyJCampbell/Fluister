// Strings of the paste rows on the Text page. They live here, inside S23's owned paths, because
// core/src/strings/settings.ts belongs to S18 (see the PR's Spec questions).
import type { SettableMethod } from './paste-options';

export const pasteStrings = {
  method: 'How text is inserted',
  methodHelp: 'Clipboard paste works in almost every app. Typing never touches the clipboard.',
  methods: {
    clipboard: 'Paste with Ctrl+V',
    shiftInsert: 'Paste with Shift+Insert',
    type: 'Type the text',
    copyOnly: 'Only copy it',
  } satisfies Record<SettableMethod, string>,
  typeWarning: 'Typing sends each line break as the Enter key, which may send a message or submit a form.',
  delay: 'Wait before restoring the clipboard',
  delayHelp: 'Raise it if the text pasted is your old clipboard in a slow app.',
  delayValue: (ms: number) => `${ms} ms`,
} as const;
