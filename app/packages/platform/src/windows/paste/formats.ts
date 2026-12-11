// SPEC §4.7 clipboard formats, as Electron 45's async clipboard API names them (verified by S1b, D26).

/** A raw Windows clipboard format, by its registered name. */
export const rawFormat = (name: string): string => `electron application/osclipboard;format="${name}"`;

/** What the snapshot keeps (§4.7 step 4). Everything else on the clipboard is not restored (S21 lists it). */
export const SNAPSHOT_TYPES: readonly string[] = [
  'text/plain',
  'text/html',
  'text/rtf',
  'image/png',
  'text/uri-list',
  rawFormat('Preferred DropEffect'),
];

/** A snapshot above this size is not taken, so nothing is restored (`restore: skipped_large`). */
export const MAX_SNAPSHOT_BYTES = 20 * 1024 * 1024;

/** Every write Fluister makes carries this one: never the cloud clipboard (rule §2.2). */
export const CLOUD_OPT_OUT = rawFormat('CanUploadToCloudClipboard');
/** Keep a write out of the local clipboard history (Win+V) and away from clipboard monitors. */
export const HISTORY_OPT_OUTS: readonly string[] = [
  rawFormat('ExcludeClipboardContentFromMonitorProcessing'),
  rawFormat('CanIncludeInClipboardHistory'),
];

/**
 * The opt-out formats a write carries. Dictated text (paste and copy): only the cloud opt-out while the user keeps
 * `paste.clipboardHistory` on, all three with it off. The restore of the user's own content always carries all three.
 */
export function optOutTypes(allowLocalHistory: boolean): string[] {
  return allowLocalHistory ? [CLOUD_OPT_OUT] : [CLOUD_OPT_OUT, ...HISTORY_OPT_OUTS];
}
