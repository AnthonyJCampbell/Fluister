// SPEC §4.6b (D39): the personal word list.
import { describe, expect, it } from 'vitest';
import { applyWords, fixesItself } from './index';

const w = (heard: string, write: string) => ({ heard, write });

describe('applyWords', () => {
  it.each([
    ['what was heard', 'I like flow ster a lot.', [w('flow ster', 'Fluister')], 'I like Fluister a lot.'],
    ['any capitals', 'FLOWSTER works.', [w('flowster', 'Fluister')], 'Fluister works.'],
    ['a hyphen for a space', 'my flow-ster', [w('flow ster', 'Fluister')], 'my Fluister'],
    ['the word itself, other spacing', 'push it to Git Hub.', [w('', 'GitHub')], 'push it to GitHub.'],
    ['the word itself, other capitals', 'open visual studio', [w('', 'Visual Studio')], 'open Visual Studio'],
    ['a word of three letters', 'fly klm today', [w('', 'KLM')], 'fly KLM today'],
    ['before an apostrophe', "github's page", [w('', 'GitHub')], "GitHub's page"],
    ['accents', 'bij café olé', [w('cafe ole', 'x'), w('café olé', 'Café Olé')], 'bij Café Olé'],
    ['the longest first', 'the big red dog', [w('red', 'R'), w('big red dog', 'Clifford')], 'the Clifford'],
    ['no chain', 'alpha', [w('alpha', 'beta'), w('beta', 'gamma')], 'beta'],
    ['special characters', 'c plus plus', [w('c plus plus', 'C++ ($1)')], 'C++ ($1)'],
  ])('%s', (_name, text, words, want) => expect(applyWords(text, words)).toBe(want));

  it.each([
    ['inside a word', 'flowsters', [w('flowster', 'Fluister')]],
    ['in an address', 'see github.com or me@github.io', [w('', 'GitHub')]],
    ['a short word that is also ordinary', 'give it to us', [w('', 'US')]],
    ['an ordinary word', 'the table', [w('', 'Table')]],
    ['no list', 'github', []],
  ])('leaves %s', (_name, text, words) => expect(applyWords(text, words)).toBe(text));
});

describe('fixesItself', () => {
  it.each(['GitHub', 'KLM', 'Fluister', 'Visual Studio'])('%s: yes', (s) => expect(fixesItself(s)).toBe(true));
  it.each(['US', 'IT', 'Table', 'New', 'C++'])('%s: no', (s) => expect(fixesItself(s)).toBe(false));
});
