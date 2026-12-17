// SLICES S3: every MessageCode has a text within the length limits (SPEC §5.7).
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MessageCode } from '../contracts/errors';
import { en } from './en';
import { messageKinds, messages, MESSAGE_LIMITS, messageText, MIC_NAME_MAX } from './messages';

/** SPEC §5.7, copied by hand: the texts must match the table exactly. */
const SPEC_TABLE: Record<MessageCode, string> = {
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
};

/** The longest values a placeholder realistically takes. */
const WORST_CASE: Record<string, string> = {
  name: 'M'.repeat(40), // cut to 20 by messageText
  minutes: '120',
  shortcut: 'Ctrl+Alt+Shift+Win+Space',
};

function filled(code: MessageCode): string {
  switch (code) {
    case 'mic_fallback':
      return messageText(code, { name: WORST_CASE.name! });
    case 'long_forecast':
      return messageText(code, { minutes: Number(WORST_CASE.minutes) });
    case 'hotkey_in_use':
      return messageText(code, { shortcut: WORST_CASE.shortcut! });
    default:
      return messageText(code);
  }
}

const codes = Object.keys(messages) as MessageCode[];

describe('messages (SPEC §5.7)', () => {
  it('has exactly the codes and texts of the spec table', () => {
    expect(messages).toEqual(SPEC_TABLE);
  });

  it('gives every code a kind', () => {
    expect(Object.keys(messageKinds).sort()).toEqual([...codes].sort());
  });

  it.each(codes)('%s has a text within its length limit, placeholders filled', (code) => {
    const text = filled(code);
    expect(text.trim().length).toBeGreaterThan(0);
    expect(text).not.toMatch(/\{\w+\}/);
    expect(text.length).toBeLessThanOrEqual(MESSAGE_LIMITS[messageKinds[code]]);
  });

  it('holds short overlay states to the status limit', () => {
    for (const code of ['done', 'cancelled', 'busy', 'copied', 'silence_stop', 'tap_hint'] as const) {
      expect(messageKinds[code]).toBe('status');
    }
  });

  it('uses Fluister capitalised and never says hotkey', () => {
    for (const text of Object.values(messages)) {
      expect(text).not.toMatch(/fluister/);
      expect(text.toLowerCase()).not.toContain('hotkey');
    }
  });
});

describe('messageText', () => {
  it('fills placeholders', () => {
    expect(messageText('long_forecast', { minutes: 7 })).toBe('This will take about 7 min.');
    expect(messageText('hotkey_in_use', { shortcut: 'Ctrl+Shift+Space' })).toBe(
      'Ctrl+Shift+Space is used by another app. Pick another shortcut.',
    );
    expect(messageText('done')).toBe('Done');
  });

  it('cuts a device name to 20 characters', () => {
    expect(messageText('mic_fallback', { name: 'Short mic' })).toBe(
      "Using the default microphone – 'Short mic' was disconnected.",
    );
    const long = messageText('mic_fallback', { name: 'Microphone Array (Realtek High Definition Audio)' });
    const name = /'(.*)'/.exec(long)![1]!;
    expect(Array.from(name)).toHaveLength(MIC_NAME_MAX);
    expect(name.endsWith('…')).toBe(true);
    expect(messageText('mic_fallback', { name: 'x'.repeat(MIC_NAME_MAX) })).toContain(`'${'x'.repeat(MIC_NAME_MAX)}'`);
  });

  it('counts characters, not UTF-16 units, when cutting', () => {
    const name = messageText('mic_fallback', { name: '🎤'.repeat(25) });
    expect(Array.from(/'(.*)'/.exec(name)![1]!)).toHaveLength(MIC_NAME_MAX);
  });

  it('leaves unknown placeholders as they are', () => {
    // Type escape on purpose: a caller that forgets a parameter still gets readable text.
    const call = messageText as (code: string, params?: Record<string, string>) => string;
    expect(call('hotkey_in_use', {})).toBe('{shortcut} is used by another app. Pick another shortcut.');
  });
});

describe('en', () => {
  it('merges the message table and one file per UI area', () => {
    expect(Object.keys(en).sort()).toEqual(
      ['history', 'messages', 'models', 'overlay', 'settings', 'tray', 'welcome'].sort(),
    );
    expect(en.messages).toBe(messages);
  });

  it('holds only strings and nested groups of strings', () => {
    const walk = (x: unknown): void => {
      if (typeof x === 'string') return;
      expect(typeof x).toBe('object');
      for (const v of Object.values(x as object)) walk(v);
    };
    walk(en);
  });
});

describe('no length cap (S32, D34)', () => {
  // Built from parts, so this file does not find itself.
  const gone = ['cap', 'warning'].join('_');

  it('the cap warning is gone from the messages', () => {
    expect(Object.keys(messages)).not.toContain(gone);
    expect(Object.keys(messages)).toEqual(expect.arrayContaining(['silence_stop', 'transcribe_partial']));
  });

  it('and appears nowhere in the app sources, tests and end-to-end tests', () => {
    const app = new URL('../../../../', import.meta.url);
    const found: string[] = [];
    const walk = (dir: URL): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
        const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
        if (entry.isDirectory()) walk(url);
        else if (/\.(ts|tsx|mjs|json|css|html)$/.test(entry.name) && readFileSync(url, 'utf8').includes(gone)) {
          found.push(url.pathname);
        }
      }
    };
    for (const dir of ['packages/', 'e2e/', 'scripts/', 'test-support/']) walk(new URL(dir, app));
    expect(found).toEqual([]);
  });
});
