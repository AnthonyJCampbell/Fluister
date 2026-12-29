// SPEC §4.6a: writes spoken numbers as digits. Pure. Conservative: one to twelve stay words ("two ideas"), and anything
// that can be read in more than one way stays as it was said.
const EN_UNITS = 'one two three four five six seven eight nine'.split(' ');
const EN_TEENS = 'ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const EN_TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const EN_ORD_UNITS = 'first second third fourth fifth sixth seventh eighth ninth'.split(' ');
const EN_ORD_TEENS = 'thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth'.split(' ');
const EN_ORD_TENS = 'twentieth thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth'.split(' ');

const NL_UNITS = 'een twee drie vier vijf zes zeven acht negen'.split(' ');
const NL_TEENS = 'tien elf twaalf dertien veertien vijftien zestien zeventien achttien negentien'.split(' ');
const NL_TENS = 'twintig dertig veertig vijftig zestig zeventig tachtig negentig'.split(' ');

const any = (words: readonly string[]): string => `(?:${words.join('|')})`;
/** Between two words of one number. */
const GAP = '[ -]';
const START = '(?<![\\p{L}\\p{N}]|[\\p{L}\\p{N}][-.,:/])';
const END = "(?![\\p{L}\\p{N}]|[-'’][\\p{L}\\p{N}])";

const EN_TWO = `(?:${any(EN_TENS)}(?:${GAP}${any(EN_UNITS)})?|${any(EN_TEENS)})`;
const EN_TO_99 = `(?:${EN_TWO}|${any(EN_UNITS)})`;
const EN_REST = `(?: and)? ${EN_TO_99}`;
const EN_BIG =
  `(?:${EN_TO_99} thousand(?: ${any(EN_UNITS)} hundred(?:${EN_REST})?|${EN_REST})?` +
  `|(?:${any(EN_UNITS)}|${any(EN_TEENS)}) hundred(?:${EN_REST})?)`;

const NL_TWO = `(?:${any(NL_UNITS)}(?:en|ën)${any(NL_TENS)}|${any(NL_TENS)}|${any(NL_TEENS)})`;
const NL_TO_99 = `(?:${NL_TWO}|${any(NL_UNITS)})`;
const NL_REST = `(?: ?en)? ?${NL_TO_99}`;
const NL_BIG =
  `(?:${NL_TO_99} ?duizend(?: ?${any(NL_UNITS)}honderd(?:${NL_REST})?|${NL_REST})?` +
  `|(?:${any(NL_UNITS)}|${any(NL_TEENS)})honderd(?:${NL_REST})?)`;

/** 0–99 in English words, or null. */
function en99(words: string): number | null {
  const [a = '', b] = words.split(/[ -]/);
  const tens = EN_TENS.indexOf(a);
  if (tens >= 0) return (tens + 2) * 10 + (b === undefined ? 0 : EN_UNITS.indexOf(b) + 1);
  if (b !== undefined) return null;
  if (EN_TEENS.includes(a)) return EN_TEENS.indexOf(a) + 10;
  return EN_UNITS.includes(a) ? EN_UNITS.indexOf(a) + 1 : null;
}

const NL_COMPOUND = new RegExp(`^(${NL_UNITS.join('|')})(?:en|ën)(${NL_TENS.join('|')})$`);

function nl99(word: string): number | null {
  if (NL_TENS.includes(word)) return (NL_TENS.indexOf(word) + 2) * 10;
  if (NL_TEENS.includes(word)) return NL_TEENS.indexOf(word) + 10;
  if (NL_UNITS.includes(word)) return NL_UNITS.indexOf(word) + 1;
  const m = NL_COMPOUND.exec(word);
  return m === null ? null : NL_UNITS.indexOf(m[1]!) + 1 + (NL_TENS.indexOf(m[2]!) + 2) * 10;
}

const SCALES = [
  ['thousand', 1000],
  ['duizend', 1000],
  ['hundred', 100],
  ['honderd', 100],
] as const;

/** Any number the patterns above match, in either language. */
function value(phrase: string): number | null {
  const s = phrase.toLowerCase().trim();
  const small = en99(s) ?? nl99(s);
  if (small !== null) return small;
  for (const [word, size] of SCALES) {
    const at = s.indexOf(word);
    if (at < 0) continue;
    const head = s.slice(0, at).trim();
    const tail = s.slice(at + word.length).trim();
    const h = head === '' ? 1 : value(head);
    const t = tail === '' ? 0 : (value(tail) ?? value(tail.replace(/^(?:and |en ?)/, '')));
    return h === null || t === null ? null : h * size + t;
  }
  return null;
}

const re = (source: string): RegExp => new RegExp(`${START}${source}${END}`, 'giu');

const PERCENT = re(`(${EN_BIG}|${NL_BIG}|${EN_TO_99}|${NL_TO_99}|honderd) (?:percent|per cent|procent)`);
const TIME = re(
  `(at|from|until|till|by|before|after|around) ` +
    `(thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:${GAP}(?:one|two|three))?) ` +
    `((?:twenty|thirty|forty|fifty)(?:${GAP}${any(EN_UNITS)})?|${any(EN_TEENS)})`,
);
const HOUR_12 = any([...EN_UNITS, 'ten', 'eleven', 'twelve']);
const CLOCK = re(
  `(${HOUR_12})(?: ((?:twenty|thirty|forty|fifty)(?:${GAP}${any(EN_UNITS)})?|${any(EN_TEENS)}|oh ${any(EN_UNITS)}))? ([ap]\\.?m\\.?)`,
);
const YEAR = re(`(nineteen|twenty) (${EN_TWO}|oh ${any(EN_UNITS)})`);
const BIG = re(`(?:${EN_BIG}|${NL_BIG})`);
const ORDINAL = re(`(?:(${any(EN_TENS)})${GAP}(${any(EN_ORD_UNITS)})|(${any([...EN_ORD_TEENS, ...EN_ORD_TENS])}))`);
const NL_ORDINAL = re(`(${NL_TWO})(?:ste|de)`);
const TWO = re(`(?:${EN_TWO}|${NL_TWO})`);

/** A number word or a digit right beside a match: part of something longer ("three sixty"), so it is left alone. */
const NUMBER_WORD = `(?:${any([...EN_UNITS, ...EN_TEENS, ...EN_TENS])}|hundred|thousand|\\d)`;
const NUMBER_BEFORE = new RegExp(`(?:${NUMBER_WORD}[ -]|(?:hundred|thousand) and )$`, 'iu');
const NUMBER_AFTER = new RegExp(`^[ -]${NUMBER_WORD}`, 'iu');
/** "a twenty second delay" is 20 seconds; "the twenty second" and "May twenty second" are dates. */
const DATE_BEFORE = /(?:the|january|february|march|april|may|june|july|august|september|october|november|december) $/iu;
/** "de jaren tachtig" is a decade. */
const DECADE_BEFORE = /\bjaren $/iu;

/** "at 1630": the engine wrote the time as one number. After "in" it is a year, so only "at" and "om" count. */
const DIGIT_TIME = /(?<![\p{L}\p{N}])(at|om) (1[3-9]|2[0-3])([0-5]\d)(?![\p{L}\p{N}%]|[.,:/-]\d)/giu;
/** What can follow a time. Anything else may be what the number counts ("at 1650 euros"). */
const AFTER_TIME =
  /^(?:[.,;!?)]|$| (?:tomorrow|today|tonight|sharp|on|i|i'm|i've|i'll|we|we're|you|he|she|they|it|there|the|my|our|and|or|then|for|in|to|until|till|with|morgen|vandaag|vanavond|precies|uur|op|ik|wij|je|jij|hij|zij|ze|er|de|het|mijn|onze|en|of|dan|voor|met|moet|ga|gaan|heb|hebben|ben|is|komt|komen)(?![\p{L}\p{N}]))/iu;
/** A whole hour can also be a price or an amount, so it needs a word that is about time. */
const ABOUT_TIME =
  /^ (?:tomorrow|today|tonight|sharp|on \p{Lu}\p{Ll}+day|morgen|vandaag|vanavond|precies|uur|op \p{Ll}+dag)(?![\p{L}\p{N}])/u;

function suffix(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return 'th';
  return ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
}

function standsAlone(match: string, at: number, whole: string): boolean {
  return !NUMBER_BEFORE.test(whole.slice(0, at)) && !NUMBER_AFTER.test(whole.slice(at + match.length));
}

function ordinal(tens: string | undefined, unit: string | undefined, single: string | undefined): number {
  if (tens !== undefined) return value(tens)! + EN_ORD_UNITS.indexOf(unit!.toLowerCase()) + 1;
  const s = single!.toLowerCase();
  return EN_ORD_TEENS.includes(s) ? EN_ORD_TEENS.indexOf(s) + 13 : (EN_ORD_TENS.indexOf(s) + 2) * 10;
}

export function writeNumbers(text: string): string {
  return text
    .replace(PERCENT, (m, n: string) => {
      const v = value(n);
      return v === null ? m : `${v}%`;
    })
    .replace(CLOCK, (m, hour: string, minute: string | undefined, half: string, at: number, whole: string) => {
      // "which one am I": a bare small "am" is the verb.
      if ((half === 'am' && minute === undefined) || NUMBER_BEFORE.test(whole.slice(0, at))) return m;
      const min =
        minute === undefined ? '' : `:${String(value(minute.toLowerCase().replace(/^oh /, ''))!).padStart(2, '0')}`;
      return `${value(hour)!}${min} ${half}`;
    })
    .replace(DIGIT_TIME, (m, lead: string, hour: string, minute: string, at: number, whole: string) => {
      const after = whole.slice(at + m.length);
      return (minute === '00' ? ABOUT_TIME : AFTER_TIME).test(after) ? `${lead} ${hour}:${minute}` : m;
    })
    .replace(TIME, (m, lead: string, hour: string, minute: string, at: number, whole: string) => {
      const h = value(hour)!;
      // "by twenty twenty seven" and "from nineteen eighty" are years; only "at" makes 19 and 20 an hour.
      if (((h === 19 || h === 20) && lead.toLowerCase() !== 'at') || !standsAlone(m, at, whole)) return m;
      return `${lead} ${h}:${String(value(minute)!).padStart(2, '0')}`;
    })
    .replace(YEAR, (m, century: string, rest: string, at: number, whole: string) => {
      const v = value(rest.toLowerCase().replace(/^oh /, ''));
      return v === null || !standsAlone(m, at, whole) ? m : String(value(century)! * 100 + v);
    })
    .replace(BIG, (m, at: number, whole: string) => {
      const v = value(m);
      return v === null || !standsAlone(m, at, whole) ? m : String(v);
    })
    .replace(
      ORDINAL,
      (
        m,
        tens: string | undefined,
        unit: string | undefined,
        single: string | undefined,
        at: number,
        whole: string,
      ) => {
        if (!standsAlone(m, at, whole)) return m;
        if (unit?.toLowerCase() === 'second' && !m.includes('-') && !DATE_BEFORE.test(whole.slice(0, at))) return m;
        const n = ordinal(tens, unit, single);
        return `${n}${suffix(n)}`;
      },
    )
    .replace(NL_ORDINAL, (m, n: string) => {
      const v = value(n);
      return v === null || v < 13 ? m : `${v}e`;
    })
    .replace(TWO, (m, at: number, whole: string) => {
      const v = value(m);
      if (v === null || v < 13 || !standsAlone(m, at, whole) || DECADE_BEFORE.test(whole.slice(0, at))) return m;
      return String(v);
    });
}
