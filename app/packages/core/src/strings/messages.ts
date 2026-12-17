// SPEC §5.7: the message table. Its keys form MessageCode (contracts/errors.ts). Core emits codes; desktop renders
// the text. Status texts ≤ 40 characters, errors and notices ≤ 120 (strings.test.ts).

export const messages = {
  model_missing: 'No speech model yet. Opening Models…',
  mic_denied: 'Windows is blocking the microphone. Opening Microphone settings…',
  mic_unavailable: 'No microphone found. Plug one in or pick one in Settings.',
  mic_not_responding: "The microphone isn't responding. Try again or pick another in Settings.",
  mic_lost: 'The microphone disconnected. Writing what was recorded.',
  mic_fallback: "Using the default microphone – '{name}' was disconnected.",
  no_speech: "Didn't hear anything. Check the microphone in Settings.",
  tap_hint: 'Hold the shortcut while you speak.',
  busy: 'Still writing the last one…',
  cancelled: 'Cancelled.',
  long_forecast: 'This will take about {minutes} min.',
  transcribe_timeout: 'That took too long. The recording was deleted – try again or pick a faster model.',
  transcribe_failed: "Couldn't write that down. The recording was deleted.",
  transcribe_partial: "The last part couldn't be written down.",
  silence_stop: 'Stopped: nothing heard for 3 minutes.',
  engine_failed: "The speech engine didn't start. The log folder has details.",
  whisper_path_unsupported:
    "Whisper can't run on this PC: the Windows user folder has letters like é or ü. Use a Parakeet model instead.",
  done: 'Done',
  copied: 'Copied – press Ctrl+V to paste',
  hotkey_in_use: '{shortcut} is used by another app. Pick another shortcut.',
  hotkey_invalid: 'Use one or more modifier keys plus one other key.',
  download_failed: 'Download failed. Check the connection and try again.',
  hash_mismatch: 'The download was damaged and has been deleted. Try again.',
  disk_full: 'Not enough disk space for this model.',
  settings_corrupt: "Settings couldn't be read and were reset. The old file was kept.",
  history_unavailable: "History is off: Windows couldn't protect the file.",
  still_running: 'Fluister is still running. Find it in the system tray.',
  copy_failed: 'The clipboard was busy. Use Copy last dictation in the tray.',
} as const;

export type MessageCodeKey = keyof typeof messages;

/**
 * Which length limit applies (§5.7): `status` ≤ 40 characters, `error` ≤ 120. Short overlay states and hints are
 * status texts; everything that explains a problem or what to do next is held to the error limit.
 */
export const messageKinds: Record<MessageCodeKey, 'status' | 'error'> = {
  model_missing: 'error',
  mic_denied: 'error',
  mic_unavailable: 'error',
  mic_not_responding: 'error',
  mic_lost: 'error',
  mic_fallback: 'error',
  no_speech: 'error',
  tap_hint: 'status',
  busy: 'status',
  cancelled: 'status',
  long_forecast: 'status',
  transcribe_timeout: 'error',
  transcribe_failed: 'error',
  transcribe_partial: 'error',
  silence_stop: 'status',
  engine_failed: 'error',
  whisper_path_unsupported: 'error',
  done: 'status',
  copied: 'status',
  hotkey_in_use: 'error',
  hotkey_invalid: 'error',
  download_failed: 'error',
  hash_mismatch: 'error',
  disk_full: 'error',
  settings_corrupt: 'error',
  history_unavailable: 'error',
  still_running: 'error',
  copy_failed: 'error',
};

export const MESSAGE_LIMITS = { status: 40, error: 120 } as const;

/** §5.7: a device name in `mic_fallback` is cut to this many characters. */
export const MIC_NAME_MAX = 20;

/** Parameters a message needs, by code. Codes not listed take none. */
export interface MessageParams {
  mic_fallback: { name: string };
  long_forecast: { minutes: number };
  hotkey_in_use: { shortcut: string };
}

/** The text for a code with its placeholders filled. Unknown placeholders are left as they are. */
export function messageText<C extends MessageCodeKey>(
  code: C,
  ...params: C extends keyof MessageParams ? [MessageParams[C]] : []
): string {
  const values: Record<string, string | number> = { ...(params[0] ?? {}) };
  if (code === 'mic_fallback' && typeof values.name === 'string') {
    values.name = cutName(values.name);
  }
  return messages[code].replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));
}

function cutName(name: string): string {
  const chars = Array.from(name);
  return chars.length <= MIC_NAME_MAX ? name : `${chars.slice(0, MIC_NAME_MAX - 1).join('')}…`;
}
