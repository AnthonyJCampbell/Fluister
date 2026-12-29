// SPEC §4.6b (D40): names that sound like a word on the list.
import { describe, expect, it } from 'vitest';
import { applyWords } from './index';
import { sounds, soundsLike } from './sounds';

const list = (...write: string[]) => write.map((w) => ({ heard: '', write: w }));
const fluister = list('Fluister');

describe('sounds', () => {
  it.each(['Fluister', 'Flouster', 'Flauster', 'Flowster', 'Fluisteer', 'Thlauster'])('%s is flVstVr', (w) =>
    expect(sounds(w)).toBe('flVstVr'),
  );
  it('one consonant off counts in a long word only', () => {
    expect(soundsLike('Fluister', 'Flasser')).toBe(true);
    expect(soundsLike('Martin', 'Marvin')).toBe(false);
  });
  it('a vowel more or less is another name', () => {
    expect(soundsLike('Christian', 'Christina')).toBe(false);
  });
  it('the first two sounds must agree', () => {
    expect(soundsLike('Fluister', 'Foster')).toBe(false);
    expect(soundsLike('Fluister', 'Cluster')).toBe(false);
  });
  it.each([
    ['Isabella', 'Isabelle'],
    ['Marcello', 'Marcella'],
    ['Christina', 'Christine'],
    ['Nicolas', 'Nicole'],
    ['Brandon', 'Brenda'],
    ['Samantha', 'Simone'],
    ['Victoria', 'Theodore'],
    ['Jennifer', 'Jonathan'],
    ['Manchester', 'Minister'],
  ])('%s and %s are not alike', (a, b) => {
    expect(soundsLike(a, b)).toBe(false);
    expect(soundsLike(b, a)).toBe(false);
  });
  it('two spellings of one name are alike', () => {
    expect(soundsLike('Steven', 'Stephen')).toBe(true);
    expect(soundsLike('Elisabeth', 'Elizabeth')).toBe(true);
  });
  it('a short word never matches by sound', () => {
    expect(soundsLike('Maria', 'Marie')).toBe(false);
  });
});

describe('applyWords: names that sound alike', () => {
  it.each([
    ['I have been using Flasser for weeks.', 'I have been using Fluister for weeks.'],
    ['It works with Flouster and with Flauster.', 'It works with Fluister and with Fluister.'],
    ["That is Flasser's page.", "That is Fluister's page."],
    ['I think Flasser I made is good.', 'I think Fluister I made is good.'],
    ['The new Flasser, I mean.', 'The new Fluister, I mean.'],
  ])('%s → %s', (input, want) => expect(applyWords(input, fluister)).toBe(want));

  it.each([
    ['an ordinary word', 'It will fluster them, a whole cluster.'],
    ['the start of a sentence', 'Flasser is here. Flasser was there.'],
    ['a full name', 'I met Peter Flasser and Flasser Jones.'],
    ['an address or file', 'See Flasser.com and docs/Flasser or Flasser-2.'],
    ['another sound', 'I met Foster, Fletcher, Forster and Flanders.'],
    ['a day or a month', 'It is on Monday in December.'],
  ])('leaves %s', (_name, s) => expect(applyWords(s, fluister)).toBe(s));

  it('a name that is on the list itself stays, also when it sounds like another', () => {
    expect(applyWords('I met Marten and Martin.', list('Martin', 'Marten'))).toBe('I met Marten and Martin.');
    expect(applyWords('I met Marton today.', list('Martin', 'Marten'))).toBe('I met Marton today.');
  });
  it('a word that is not fixed by itself is not matched by sound either', () => {
    expect(applyWords('I like Tabel a lot.', list('Table'))).toBe('I like Tabel a lot.');
  });
});
