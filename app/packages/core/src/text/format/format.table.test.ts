// SPEC §4.6 table cases.
import { describe, expect, it } from 'vitest';
import { format, type FormatSettings } from './format';

const base: FormatSettings = { format: true, spokenCommands: true, trailingSpace: false, spokenPunctuation: false };
type Row = [name: string, input: string, expected: string, override?: Partial<FormatSettings>];
const cases: Row[] = [
  ['capitalises first letter', 'hello there', 'Hello there'],
  ['capitalises after sentence ends', 'hello. how are you? fine! ok', 'Hello. How are you? Fine! Ok'],
  ['capitalises after newline', 'one\ntwo', 'One\nTwo'],
  ['removes space before period', 'hello .', 'Hello.'],
  ['removes space before comma', 'hello , world', 'Hello, world'],
  ['removes space before colon and semicolon', 'note : a ; b', 'Note: a; b'],
  ['removes space before ! and ?', 'what ? no !', 'What? No!'],
  ['collapses spaces', 'a    b   c', 'A b c'],
  ['trims each line', '  a  \n  b  ', 'A\nB'],
  ['empty stays empty', '', ''],
  ['keeps url', 'see https://example.com/a.b?x=1 now', 'See https://example.com/a.b?x=1 now'],
  ['url then sentence end', 'go to https://example.com/docs. then stop', 'Go to https://example.com/docs. Then stop'],
  ['keeps www url', 'visit www.example.nl today', 'Visit www.example.nl today'],
  ['keeps bare domain', 'open example.com now', 'Open example.com now'],
  ['domain at sentence end', 'open example.com. then go', 'Open example.com. Then go'],
  ['keeps email', 'mail jan@example.nl please', 'Mail jan@example.nl please'],
  ['email at start', 'jan@example.nl wrote back', 'jan@example.nl wrote back'],
  ['keeps version with v', 'we ship v2.1.3 today', 'We ship v2.1.3 today'],
  ['keeps version without v', 'node 24.1.0 is out', 'Node 24.1.0 is out'],
  ['keeps file name', 'open notes.txt first', 'Open notes.txt first'],
  ['keeps dotted file name', 'edit app.config.json now', 'Edit app.config.json now'],
  ['keeps two-letter country domain', 'site.tv is my site', 'site.tv is my site'],
  ['domain with spoken period before it', 'go to period.tv now', 'Go to period.tv now', { spokenPunctuation: true }],
  ['version suffix leaves the sentence period', 'ship v1.2.3-beta. then go', 'Ship v1.2.3-beta. Then go'],
  ['hello.world is not split', 'hello.world', 'Hello.world'],
  ['e.g. keeps case after', 'use tools, e.g. a hammer', 'Use tools, e.g. a hammer'],
  ['i.e. keeps case after', 'that is i.e. fine', 'That is i.e. fine'],
  ['etc. keeps case after', 'apples etc. are good', 'Apples etc. are good'],
  ['vs. keeps case after', 'cats vs. dogs', 'Cats vs. dogs'],
  ['bijv. keeps case after', 'dingen, bijv. een hamer', 'Dingen, bijv. een hamer'],
  ['o.a. keeps case after', 'dingen o.a. een hamer', 'Dingen o.a. een hamer'],
  ['d.w.z. keeps case after', 'dat is d.w.z. goed', 'Dat is d.w.z. goed'],
  ['m.a.w. keeps case after', 'dat is m.a.w. goed', 'Dat is m.a.w. goed'],
  ['new line', 'hello new line world', 'Hello\nWorld'],
  ['new line with commas', 'hello, new line, world', 'Hello\nWorld'],
  ['new paragraph', 'hello new paragraph world', 'Hello\n\nWorld'],
  ['NEW LINE is case-insensitive', 'hello NEW LINE world', 'Hello\nWorld'],
  ['nieuwe regel', 'hallo nieuwe regel wereld', 'Hallo\nWereld'],
  ['nieuwe alinea', 'hallo nieuwe alinea wereld', 'Hallo\n\nWereld'],
  ['commands off', 'hello new line world', 'Hello new line world', { spokenCommands: false }],
  ['the trial period is untouched', 'the trial period ends', 'The trial period ends'],
  ['punt is untouched when off', 'dat is een punt van kritiek', 'Dat is een punt van kritiek'],
  ['spoken period', 'hello period how are you', 'Hello. How are you', { spokenPunctuation: true }],
  ['spoken comma', 'hello comma world', 'Hello, world', { spokenPunctuation: true }],
  ['spoken question mark', 'really question mark', 'Really?', { spokenPunctuation: true }],
  ['spoken exclamation mark', 'wow exclamation mark', 'Wow!', { spokenPunctuation: true }],
  ['spoken colon', 'note colon this', 'Note: this', { spokenPunctuation: true }],
  ['spoken full stop', 'done full stop next', 'Done. Next', { spokenPunctuation: true }],
  ['dutch komma and punt', 'hallo komma wereld punt', 'Hallo, wereld.', { spokenPunctuation: true }],
  ['dutch vraagteken', 'echt vraagteken', 'Echt?', { spokenPunctuation: true }],
  ['dutch uitroepteken', 'top uitroepteken', 'Top!', { spokenPunctuation: true }],
  ['dutch dubbele punt', 'let op dubbele punt hier', 'Let op: hier', { spokenPunctuation: true }],
  ['trailing space', 'hello', 'Hello ', { trailingSpace: true }],
  ['no trailing space after newline', 'hello new line', 'Hello\n', { trailingSpace: true }],
  ['trailing space not doubled', 'hello  ', 'Hello ', { trailingSpace: true }],
  ['empty with trailing space', '', '', { trailingSpace: true }],
  ['parakeet punctuated input', 'Hello, world. This is fine.', 'Hello, world. This is fine.'],
  [
    'parakeet input with trailing space',
    'Hello, world. This is fine.',
    'Hello, world. This is fine. ',
    { trailingSpace: true },
  ],
  ['format off keeps text', 'hello  .', 'hello  .', { format: false }],
  ['format off still adds trailing space', 'hello', 'hello ', { format: false, trailingSpace: true }],
  ['crlf is normalised', 'a\r\nb', 'A\nB'],
];

describe('format (table)', () => {
  it('has at least 40 cases', () => expect(cases.length).toBeGreaterThanOrEqual(40));
  it.each(cases)('%s', (_name, input, expected, override) => {
    expect(format(input, { ...base, ...override })).toBe(expected);
  });
});
