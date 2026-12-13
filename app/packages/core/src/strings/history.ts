// SPEC §5.7: user-facing text for the history (owner S22). The page is §5.4; the stored data is §4.8.
import type { StringTable } from './types';

export const history = {
  pageTitle: 'History',
  description: 'What you dictated recently. It stays on this computer, encrypted.',
  searchLabel: 'Search dictations',
  searchHint: 'Search',
  listLabel: 'Dictations',
  /** `{shortcut}` is the dictation shortcut as keys, e.g. "Ctrl+Alt+Space". */
  empty: 'No dictations yet. Press {shortcut} and speak.',
  noResults: 'No dictations match that search.',
  off: 'History is turned off. Dictations are not kept.',
  unavailable: "History is off: Windows couldn't protect the file.",
  copy: 'Copy',
  copied: 'Copied',
  copyFailed: 'The clipboard was busy. Try again.',
  notFound: 'That dictation is already gone.',
  delete: 'Delete',
  deleteFailed: "Couldn't delete that. Try again.",
  clearAll: 'Clear all',
  clearFailed: "Couldn't clear the history. Try again.",
  confirmTitle: 'Clear all history?',
  confirmBody: 'This deletes every saved dictation. It cannot be undone.',
  confirmClear: 'Clear all',
  cancel: 'Cancel',
  /** Accessible name of a row's button: the action plus the start of the dictation. */
  rowAction: '{action}: {text}',
  outcome: { pasted: 'Pasted', copied: 'Copied' },
  meta: '{time} · {duration} · {language} · {outcome}',
} as const satisfies StringTable;
