// SPEC §4.6: pure text formatter. `format(text, settings.text)`; it never knows whether a paste follows.
import type { Settings } from '../../contracts/settings';

/** The switches the formatter reads. */
export type FormatSettings = Pick<
  Settings['text'],
  'format' | 'spokenCommands' | 'trailingSpace' | 'spokenPunctuation'
>;

const OPEN = '';
const CLOSE = '';
const PLACEHOLDER = new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g');

const ABBREVIATIONS = ['e.g.', 'i.e.', 'etc.', 'vs.', 'bijv.', 'o.a.', 'd.w.z.', 'm.a.w.'];
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const FILE_EXT =
  'txt|md|pdf|docx?|xlsx?|pptx?|csv|json|ya?ml|xml|html?|css|jsx?|tsx?|mjs|cjs|py|rs|go|java|exe|dll|zip|png|jpe?g|gif|svg|wav|mp3|mp4|log|ini|toml|sh|ps1|bat';
// Any two-letter (country code) TLD, plus the common longer ones. Longer words ("hello.world") are not domains.
const TLD = '[a-z]{2}|com|org|net|dev|app|info';

// Order matters: longer, more specific spans first. Each match is replaced before the next pattern runs.
const PROTECTED: RegExp[] = [
  /\b(?:https?:\/\/|www\.)[^\s]*[^\s.,!?:;)'"]/giu,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu,
  new RegExp(`(?<![\\w.])(?:${ABBREVIATIONS.map(escapeRe).join('|')})(?!\\w)`, 'giu'),
  /(?<![\w.])v?\d+(?:\.\d+)+(?:-\w+(?:\.\w+)*)?(?!\w)/giu,
  new RegExp(`\\b[\\w-]+(?:\\.[\\w-]+)*\\.(?:${FILE_EXT})\\b`, 'giu'),
  new RegExp(
    `\\b[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.(?:${TLD})\\b(?:/[^\\s\\uE000\\uE001]*[^\\s.,!?:;)'"\\uE000\\uE001])?`,
    'giu',
  ),
];

const alternation = (phrases: string[]): string =>
  [...phrases]
    .sort((a, b) => b.length - a.length)
    .map((p) => p.replace(/ /g, '[ \\t]+'))
    .join('|');

/** A spoken phrase, with the comma before it and the stray punctuation after it. */
const spoken = (phrases: string[], after: string): RegExp =>
  new RegExp(`[ \\t]*,?[ \\t]*(?<![\\p{L}\\p{N}])(?:${alternation(phrases)})(?![\\p{L}\\p{N}])${after}`, 'giu');

const NEW_LINE = spoken(['new line', 'nieuwe regel'], '[,.;:!?]*[ \\t]*');
const NEW_PARAGRAPH = spoken(['new paragraph', 'nieuwe alinea'], '[,.;:!?]*[ \\t]*');

const SPOKEN_PUNCTUATION: [RegExp, string][] = [
  [spoken(['question mark', 'vraagteken'], '[.,;]?'), '?'],
  [spoken(['exclamation mark', 'uitroepteken'], '[.,;]?'), '!'],
  [spoken(['colon', 'dubbele punt'], '[.,;]?'), ':'], // before 'punt', which it contains
  [spoken(['full stop', 'period', 'punt'], '[.,;]?'), '.'],
  [spoken(['comma', 'komma'], '[.,;]?'), ','],
];

export function format(input: string, settings: FormatSettings): string {
  let text = input.replace(/[]/g, '').replace(/\r\n?/g, '\n');

  const spans: string[] = [];
  for (const re of PROTECTED) {
    text = text.replace(re, (m) => {
      spans.push(m);
      return `${OPEN}${spans.length - 1}${CLOSE}`;
    });
  }

  if (settings.spokenCommands) {
    text = text.replace(NEW_PARAGRAPH, '\n\n').replace(NEW_LINE, '\n');
  }

  if (settings.spokenPunctuation) {
    for (const [re, symbol] of SPOKEN_PUNCTUATION) text = text.replace(re, symbol);
  }

  if (settings.format) {
    text = text
      .split('\n')
      .map((line) =>
        line
          .replace(/[ \t]+([.,!?:;])/g, '$1')
          .replace(/[ \t]{2,}/g, ' ')
          .trim(),
      )
      .join('\n');
    text = text.replace(/(^|[.!?][ \t]+)(\p{Ll})/gmu, (_m, lead: string, ch: string) => lead + ch.toUpperCase());
  }

  text = text.replace(PLACEHOLDER, (_m, i: string) => spans[Number(i)] ?? '');

  if (settings.trailingSpace) {
    text = text.replace(/[ \t]+$/, '');
    if (text !== '' && !text.endsWith('\n')) text += ' ';
  }
  return text;
}
