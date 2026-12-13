// S22 Done when: search filters the list; rows and the empty state read correctly.
import { describe, expect, it } from 'vitest';
import { emptyText, entryMeta, formatDuration, rowActionName, searchEntries, type Entry } from './model';

const e = (id: string, text: string, over: Partial<Entry> = {}): Entry => ({
  id,
  time: new Date(2026, 11, 13, 14, 2).getTime(),
  text,
  durationMs: 7000,
  language: 'en',
  model: 'm',
  outcome: 'pasted',
  ...over,
});

describe('searchEntries', () => {
  const list = [e('1', 'Hello World'), e('2', 'goede morgen'), e('3', 'hello again')];
  it('matches case-insensitively and keeps the order', () => {
    expect(searchEntries(list, 'HELLO').map((x) => x.id)).toEqual(['1', '3']);
  });
  it('keeps everything for an empty or blank query, and nothing for no match', () => {
    expect(searchEntries(list, '')).toHaveLength(3);
    expect(searchEntries(list, '   ')).toHaveLength(3);
    expect(searchEntries(list, 'zzz')).toEqual([]);
  });
});

describe('row text', () => {
  it('formats durations', () => {
    expect(formatDuration(7000)).toBe('0:07');
    expect(formatDuration(65_400)).toBe('1:05');
  });
  it('builds the meta line, with a date only when not today', () => {
    const now = new Date(2026, 11, 13, 18, 0).getTime();
    const today = entryMeta(e('1', 'x'), now, 'en-GB');
    expect(today).toBe('14:02 · 0:07 · EN · Pasted');
    const old = entryMeta(
      e('1', 'x', { time: new Date(2026, 11, 1, 9, 5).getTime(), outcome: 'copied' }),
      now,
      'en-GB',
    );
    expect(old).toBe('1 Dec 09:05 · 0:07 · EN · Copied');
  });
  it('fills the shortcut into the empty text and shortens long names', () => {
    expect(emptyText('Ctrl+Alt+Space')).toBe('No dictations yet. Press Ctrl+Alt+Space and speak.');
    expect(rowActionName('Copy', 'short')).toBe('Copy: short');
    expect(rowActionName('Copy', 'x'.repeat(60))).toBe(`Copy: ${'x'.repeat(40)}…`);
  });
});
