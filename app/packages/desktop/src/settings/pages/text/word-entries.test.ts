import { settingsPatchSchema } from '@fluister/core/settings/schema';
import { describe, expect, it } from 'vitest';
import { addHeard, addWord, removeWord, rows, WORD_MAX, WORDS_MAX } from './word-entries';

const e = (heard: string, write: string) => ({ heard, write });

describe('addWord', () => {
  it('trims and appends a word on its own', () => {
    expect(addWord([e('', 'Vitest')], ' GitHub ')).toEqual([e('', 'Vitest'), e('', 'GitHub')]);
  });
  it('adds nothing that is there already, whether or not it has wrong spellings', () => {
    expect(addWord([e('', 'GitHub')], 'GitHub')).toBeNull();
    expect(addWord([e('get hop', 'GitHub')], 'GitHub')).toBeNull();
  });
  it('other capitals change the spelling and keep the rest', () => {
    expect(addWord([e('get hop', 'Github'), e('', 'Vitest')], 'GitHub')).toEqual([
      e('get hop', 'GitHub'),
      e('', 'Vitest'),
    ]);
  });
  it('refuses nothing, too much, and a full list', () => {
    expect(addWord([], '  ')).toBeNull();
    expect(addWord([], 'y'.repeat(WORD_MAX + 1))).toBeNull();
    expect(
      addWord(
        Array.from({ length: WORDS_MAX }, (_, i) => e('', `w${i}`)),
        'new',
      ),
    ).toBeNull();
  });
});

describe('addHeard', () => {
  const list = [e('', 'Vitest'), e('', 'GitHub'), e('', 'Fluister')];
  it('gives a word its first and second wrong spelling, in place', () => {
    const one = addHeard(list, 'GitHub', ' get  hop ')!;
    expect(one).toEqual([e('', 'Vitest'), e('get hop', 'GitHub'), e('', 'Fluister')]);
    expect(addHeard(one, 'GitHub', 'kit hub')).toEqual([
      e('', 'Vitest'),
      e('get hop', 'GitHub'),
      e('kit hub', 'GitHub'),
      e('', 'Fluister'),
    ]);
  });
  it('moves a spelling that belonged to another word', () => {
    expect(addHeard([e('flow ster', 'Vitest'), e('', 'Fluister')], 'Fluister', 'Flow Ster')).toEqual([
      e('Flow Ster', 'Fluister'),
    ]);
  });
  it('refuses the word itself, a repeat, and nothing', () => {
    expect(addHeard(list, 'GitHub', 'github')).toBeNull();
    expect(addHeard([e('get hop', 'GitHub')], 'GitHub', 'Get Hop')).toBeNull();
    expect(addHeard(list, 'GitHub', ' ')).toBeNull();
  });
});

describe('rows and removeWord', () => {
  const list = [e('get hop', 'GitHub'), e('', 'Vitest'), e('kit hub', 'GitHub')];
  it('one row per word', () => {
    expect(rows(list)).toEqual([
      { write: 'GitHub', heard: ['get hop', 'kit hub'] },
      { write: 'Vitest', heard: [] },
    ]);
  });
  it('removes a word with all its spellings', () => {
    expect(removeWord(list, 'GitHub')).toEqual([e('', 'Vitest')]);
  });
  it('what the page makes, the settings schema accepts', () => {
    const words = addHeard(addWord([], 'y'.repeat(WORD_MAX))!, 'y'.repeat(WORD_MAX), 'x'.repeat(WORD_MAX))!;
    expect(settingsPatchSchema.safeParse({ text: { words } }).success).toBe(true);
  });
});
