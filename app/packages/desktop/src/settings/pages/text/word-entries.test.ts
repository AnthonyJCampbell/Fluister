import { settingsPatchSchema } from '@fluister/core/settings/schema';
import { describe, expect, it } from 'vitest';
import { addWord, WORD_MAX, WORDS_MAX } from './word-entries';

describe('addWord', () => {
  it('trims and appends', () => {
    expect(addWord([], ' flow ster ', ' Fluister ')).toEqual([{ heard: 'flow ster', write: 'Fluister' }]);
  });
  it('replaces an entry for the same heard words, whatever the capitals', () => {
    const one = [{ heard: 'flow ster', write: 'Flowster' }];
    expect(addWord(one, 'Flow Ster', 'Fluister')).toEqual([{ heard: 'Flow Ster', write: 'Fluister' }]);
  });
  it('keeps two entries without heard words apart', () => {
    expect(addWord([{ heard: '', write: 'GitHub' }], '', 'Vitest')).toHaveLength(2);
  });
  it('refuses an empty or too long word, and a full list', () => {
    expect(addWord([], 'x', '  ')).toBeNull();
    expect(addWord([], 'x', 'y'.repeat(WORD_MAX + 1))).toBeNull();
    const full = Array.from({ length: WORDS_MAX }, (_, i) => ({ heard: `h${i}`, write: 'w' }));
    expect(addWord(full, 'new', 'w')).toBeNull();
    expect(addWord(full, 'h3', 'w')).toHaveLength(WORDS_MAX);
  });
  it('what it accepts, the settings schema accepts', () => {
    const words = addWord([], 'x'.repeat(WORD_MAX), 'y'.repeat(WORD_MAX))!;
    expect(settingsPatchSchema.safeParse({ text: { words } }).success).toBe(true);
  });
});
