// SPEC §4.5 rule 6 (D39): the tidy join. `|` marks a cut in these tables.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { joinPieces, PARAGRAPH_MIN_WORDS, PARAGRAPH_PAUSE_MS, type Piece } from './index';

const cut = (s: string, pauseMs = 800): Piece[] => s.split('|').map((t) => ({ text: t.trim(), pauseMs }));
const tidy = (s: string): string => joinPieces(cut(s), { tidy: true, paragraphs: false });

describe('tidy: the text around a cut', () => {
  it.each([
    [
      'a capital in the middle of a sentence',
      'I put it on the | Table by the window.',
      'I put it on the table by the window.',
    ],
    ['after a comma', 'If it rains, | We stay inside.', 'If it rains, we stay inside.'],
    [
      'a full stop after a word that never ends a sentence',
      'I moved it to the. | Second page.',
      'I moved it to the second page.',
    ],
    ['the same without a cut', 'I moved it to the. Second page.', 'I moved it to the second page.'],
    ['is, after a noun', 'The current version is. | A little too long.', 'The current version is a little too long.'],
    ['can, before a verb', 'I hope that I can. | Find a better way.', 'I hope that I can find a better way.'],
    [
      'a full stop when the next piece starts small',
      'I made a recording. | to test it.',
      'I made a recording to test it.',
    ],
    [
      'the same with a small filler',
      'It is on GitHub. | um where it is hosted.',
      'It is on GitHub where it is hosted.',
    ],
    ['the same after a filler with a full stop', 'I think um. | that it works.', 'I think that it works.'],
    [
      'the start of a clause',
      'Het is te laat, dus ik. | Moet het maar doen.',
      'Het is te laat, dus ik moet het maar doen.',
    ],
    [
      'the start of a clause in English',
      'It is late because we. | Started late.',
      'It is late because we started late.',
    ],
    ['three dots at a cut', 'Dat moet... | Inzetten op kwaliteit.', 'Dat moet Inzetten op kwaliteit.'],
    ['three dots before a common word', 'De bewegingen van... | De bestuurders.', 'De bewegingen van de bestuurders.'],
    ['Dutch', 'We moeten het | Morgen doen.', 'We moeten het morgen doen.'],
    [
      'an ordinary word by its ending',
      'It was part of the | Interviewing process.',
      'It was part of the interviewing process.',
    ],
    [
      'a word the dictation also has in lower case',
      'The gadget broke. Then a | Gadget arrived.',
      'The gadget broke. Then a gadget arrived.',
    ],
  ])('repairs %s', (_name, input, want) => expect(tidy(input)).toBe(want));

  it.each([
    ['a name after a cut', 'I gave the book to | Marie last week.'],
    ['a name that is also seen elsewhere', 'I called Baker twice. Then I saw | Baker again.'],
    ['an acronym', 'It runs on the | API we built.'],
    ['a name that starts with an ordinary word', 'I moved to | New York last year.'],
    ['a single letter', 'We go with option | A. But not today.'],
    ['I', 'And then | I went home.'],
    ["I'm", "And then | I'm done."],
    ['a month', 'It starts in | May next year.'],
    ['inner capitals', 'I pushed it to | GitHub today.'],
    ['a real end on "for"', 'That is what it is for. | To me it is fine.'],
    ['a real end on "on"', 'Turn it on. | Then wait.'],
    ['a real end on "is"', 'That is what it is. | A new day starts.'],
    ['a real end on "to"', 'It is the place I want to go to. | And so we go.'],
    ['a real end on "of"', 'I have a basic understanding of. | Like I said, it is new.'],
    ['a question', 'Is it done? | The rest is fine.'],
    ['a full stop that may be right', 'We can build it here. | To save time we start now.'],
    ['an abbreviation before a small letter', 'Apples, pears etc. | and more at 8 p.m. | or later.'],
    ['a small letter without a cut', 'He works at example. inc.'],
    ['a pronoun that does end the sentence', 'Dat ben ik. | Het is goed.'],
    ['vitamin A', 'I take vitamin A. | Then I eat.'],
  ])('leaves %s alone', (_name, input) => expect(tidy(input)).toBe(input.replace(/ \| /g, ' ')));

  it('does not touch a place where the engine itself split', () => {
    const pieces: Piece[] = [
      { text: 'I put it on the', pauseMs: 0 },
      { text: 'Table by the window.', pauseMs: null },
    ];
    expect(joinPieces(pieces, { tidy: true, paragraphs: false })).toBe('I put it on the Table by the window.');
  });
});

describe('tidy: fillers', () => {
  it.each([
    ['at the start', 'Um, but it works.', 'But it works.'],
    ['on its own', 'It works. Um. Then it stops.', 'It works. Then it stops.'],
    ['only a filler before a cut', 'It works. Um | But it is slow.', 'It works. But it is slow.'],
    ['after a cut in a sentence', 'It is a longer | Um | Table than that.', 'It is a longer table than that.'],
    ['between commas', 'I like the report, um, because it is short.', 'I like the report, because it is short.'],
    [
      'a comma that belonged to the filler',
      'I wonder whether, uh, the bill was paid.',
      'I wonder whether the bill was paid.',
    ],
    ['a filler that ends the sentence', 'I am not sure um. Then again, yes.', 'I am not sure. Then again, yes.'],
    ['a filler that starts a sentence', 'It is eight PM Uh This is new.', 'It is eight PM. This is new.'],
    ['a filler before a name', 'It was Uh Marie again.', 'It was Marie again.'],
    [
      'a filler between a full stop and a cut',
      'That is the truth. Uh | lot of work.',
      'That is the truth. Lot of work.',
    ],
    ['two in a row', 'Say uh Uh. Weather and news.', 'Say. Weather and news.'],
    ['Dutch', 'Er zijn, eh, twee opties en euh drie vragen.', 'Er zijn twee opties en drie vragen.'],
    ['nothing else', 'Um. Uh.', ''],
  ])('takes out %s', (_name, input, want) => expect(tidy(input)).toBe(want));

  it.each([
    'Uh-huh, that is right.',
    'It is nice, eh?',
    'The UM campus is big.',
    'Er is een probleem.',
    'It is 5 mm wide.',
    'Mail info@um.example now.',
    'Oh, I see.',
    'The umbrella is wet.',
  ])('keeps %s', (s) => expect(tidy(s)).toBe(s));
});

describe('tidy: repeats and false starts', () => {
  it.each([
    ['and and whether it fits.', 'and whether it fits.'],
    ['part of the the the plan.', 'part of the plan.'],
    ["I I've known that.", "I've known that."],
    ['I w weighed it.', 'I weighed it.'],
    ['It would r require work.', 'It would require work.'],
    ['a bit of sh show.', 'a bit of show.'],
    ['ik ik weet het.', 'ik weet het.'],
    ['We want to uh to leave.', 'We want to leave.'],
    ['I said the, the plan.', 'I said the, the plan.'],
    ['I know that that works.', 'I know that that works.'],
    ['It is very very good.', 'It is very very good.'],
    ['He had had enough.', 'He had had enough.'],
    ['No, no.', 'No, no.'],
    ['It is 5 m more.', 'It is 5 m more.'],
  ])('%s → %s', (input, want) => expect(tidy(input)).toBe(want));
});

describe('paragraphs', () => {
  const long = `${Array.from({ length: PARAGRAPH_MIN_WORDS }, () => 'word').join(' ')}.`;
  const two = (first: string, second: string, pauseMs: number | null, paragraphs = true): string =>
    joinPieces(
      [
        { text: first, pauseMs: 0 },
        { text: second, pauseMs },
      ],
      { tidy: true, paragraphs },
    );

  it('starts one after a long pause that follows a finished sentence', () => {
    expect(two(long, 'Next idea.', PARAGRAPH_PAUSE_MS)).toBe(`${long}\n\nNext idea.`);
  });
  it.each([
    ['the pause is shorter', two(long, 'Next idea.', PARAGRAPH_PAUSE_MS - 1)],
    ['the sentence goes on', two(long.slice(0, -1), 'Table.', 9000)],
    ['the paragraph is still short', two('One line.', 'Next idea.', 9000)],
    ['the setting is off', two(long, 'Next idea.', 9000, false)],
    ['the pause is unknown', two(long, 'Next idea.', null)],
  ])('starts none when %s', (_name, text) => expect(text).not.toContain('\n'));

  it('adds up the pauses around a piece that was only a filler', () => {
    const pieces = [
      { text: long, pauseMs: 0 },
      { text: 'Um.', pauseMs: 1500 },
      { text: 'Next idea.', pauseMs: 1500 },
    ];
    expect(joinPieces(pieces, { tidy: true, paragraphs: true })).toBe(`${long}\n\nNext idea.`);
  });
});

describe('tidy (properties)', () => {
  const word = fc.constantFrom(
    ...'the table is Marie to and um uh I it works, done. Then can find Baker. of a Interviewing what? very that... w weighed het'.split(
      ' ',
    ),
  );
  const pieces = fc.array(
    fc.record({ text: fc.array(word, { maxLength: 8 }).map((w) => w.join(' ')), pauseMs: fc.nat(6000) }),
    { maxLength: 6 },
  );
  const words = (s: string): string[] =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, '')
      .split(/\s+/)
      .filter((w) => w !== '');

  it('never adds, changes or reorders a word: the result is what was said with some words left out', () => {
    fc.assert(
      fc.property(pieces, (p) => {
        const said = words(p.map((x) => x.text).join(' '));
        let at = 0;
        for (const w of words(joinPieces(p, { tidy: true, paragraphs: true }))) {
          at = said.indexOf(w, at) + 1;
          if (at === 0) return false;
        }
        return true;
      }),
    );
  });

  it('switched off, it is a plain join', () => {
    fc.assert(
      fc.property(pieces, (p) => {
        const plain = p
          .map((x) => x.text)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        expect(joinPieces(p, { tidy: false, paragraphs: false })).toBe(plain);
      }),
    );
  });
});
