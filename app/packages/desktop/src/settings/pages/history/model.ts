// Pure parts of the History page: search, and the text of one row. No React, so they are unit-tested directly.
import { history as t } from '@fluister/core/strings/history';

export interface Entry {
  id: string;
  time: number;
  text: string;
  durationMs: number;
  language: string;
  model: string;
  outcome: 'pasted' | 'copied';
}

const fill = (template: string, values: Record<string, string>): string =>
  template.replace(/\{(\w+)\}/g, (_m, key: string) => values[key] ?? '');

/** Entries whose text contains the query, case-insensitively; an empty query keeps everything. Order is kept. */
export function searchEntries(entries: readonly Entry[], query: string): Entry[] {
  const q = query.trim().toLocaleLowerCase();
  return q === '' ? [...entries] : entries.filter((e) => e.text.toLocaleLowerCase().includes(q));
}

/** "0:07" or "1:05". */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const LANGUAGE_NAMES: Record<string, string> = { en: 'EN', nl: 'NL' };

/** "14:02 · 0:07 · EN · Pasted" with the date in front when the entry is not from today. */
export function entryMeta(entry: Entry, now: number, locale?: string): string {
  const when = new Date(entry.time);
  const sameDay = when.toDateString() === new Date(now).toDateString();
  const clock = when.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const time = sameDay ? clock : `${when.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} ${clock}`;
  return fill(t.meta, {
    time,
    duration: formatDuration(entry.durationMs),
    language: LANGUAGE_NAMES[entry.language] ?? entry.language.toUpperCase(),
    outcome: t.outcome[entry.outcome],
  });
}

/** The empty-state text with the shortcut filled in. */
export const emptyText = (shortcut: string): string => fill(t.empty, { shortcut });

/** The accessible name of a row's button: the action and the start of the dictation. */
export function rowActionName(action: string, text: string): string {
  const short = text.length > 40 ? `${text.slice(0, 40)}…` : text;
  return fill(t.rowAction, { action, text: short });
}
