// SPEC §4.6b (D40): names that sound like a word on the list. Pure.
//
// The engine hears a name it does not know and writes it a little differently every time. Spelled out they look far
// apart ("Flouster", "Flauster", "Flasser"), as sounds they are nearly one word. The guard against changing real words
// is the engine's own capital: in the middle of a sentence it marks what it heard as a name.
import { COMMON_ENDING, COMMON_WORDS } from '../tidy/common';

/** Names everybody uses; never a misheard word. */
const WELL_KNOWN = new Set(
  (
    'monday tuesday wednesday thursday friday saturday sunday january february march april may june july august ' +
    'september october november december christmas easter english dutch german french spanish european american ' +
    'maandag dinsdag woensdag donderdag vrijdag zaterdag zondag januari februari maart mei juni juli augustus oktober ' +
    'kerstmis pasen engels nederlands duits frans spaans amsterdam rotterdam utrecht london paris berlin europe america ' +
    'google microsoft windows android youtube facebook instagram whatsapp linkedin netflix spotify amazon apple'
  ).split(' '),
);

const VOWEL = 'V';
/** Equal sounds count from this many on; one different consonant only in a long word. */
const MIN_SOUNDS = 5;
const MIN_SOUNDS_FOR_ONE_OFF = 7;

/**
 * A word as a string of sounds: every group of vowels is one `V`, and consonants that are easily confused are one
 * letter. "Fluister", "Flouster" and "Flowster" are all `flVstVr`.
 */
export function sounds(word: string): string {
  return word
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ij/g, 'y')
    .replace(/ph|th/g, 'f')
    .replace(/sch|sh/g, 's')
    .replace(/ch|ck|q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/c(?=[eiy])|z/g, 's')
    .replace(/c/g, 'k')
    .replace(/v/g, 'f')
    .replace(/d/g, 't')
    .replace(/b/g, 'p')
    .replace(/(?<=[aeiouy])[wh]/g, '')
    .replace(/[aeiouy]+/g, VOWEL)
    .replace(/(.)\1+/g, '$1');
}

/** Whether `b` is `a` with one consonant added, left out or changed, between the first two sounds and the last. */
function oneConsonantOff(a: string, b: string): boolean {
  if (a.slice(0, 2) !== b.slice(0, 2) || a.at(-1) !== b.at(-1) || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const [x, y] = [a.slice(i, a.length - j), b.slice(i, b.length - j)];
  return x.length <= 1 && y.length <= 1 && x !== VOWEL && y !== VOWEL;
}

/** Letters to add, drop or change to get from one word to the other. */
function letterDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]!;
}

/** "Isabella" and "Isabelle", "Marcello" and "Marcella" are different people: a vowel at the end must be the same. */
function sameEnding(a: string, b: string): boolean {
  const vowel = /[aeiouy]$/;
  return !(vowel.test(a) || vowel.test(b)) || a.at(-1) === b.at(-1);
}

export function soundsLike(word: string, heard: string): boolean {
  const [w, h] = [word.toLowerCase(), heard.toLowerCase()];
  const [a, b] = [sounds(w), sounds(h)];
  if (a.length < MIN_SOUNDS || !sameEnding(w, h)) return false;
  if (a === b) return true;
  // One sound off is much weaker evidence, so then the letters must be close too ("Samantha" is not "Simone").
  return (
    a.length >= MIN_SOUNDS_FOR_ONE_OFF &&
    oneConsonantOff(a, b) &&
    letterDistance(w, h) < 0.4 * Math.max(w.length, h.length)
  );
}

const isName = (w: string | undefined): boolean =>
  w !== undefined && /^\p{Lu}\p{Ll}/u.test(w) && !COMMON_WORDS.has(w.toLowerCase());

/** A word of at least five letters with a capital, not inside an address, a file name or a path. */
const CAPITALISED = /(?<![\p{L}\p{N}@/\\_]|[\p{L}\p{N}][-.])\p{Lu}\p{Ll}{4,}(?![\p{L}\p{N}@/\\_]|[-.][\p{L}\p{N}])/gu;

/** Replaces a name in the middle of a sentence that sounds like exactly one word on the list. */
export function applySoundAlikes(text: string, words: readonly string[]): string {
  const single = [...new Set(words)].filter((w) => /^\p{L}+$/u.test(w));
  const listed = new Set(words.map((w) => w.toLowerCase()));
  return text.replace(CAPITALISED, (match: string, at: number) => {
    const w = match.toLowerCase();
    if (listed.has(w) || COMMON_WORDS.has(w) || WELL_KNOWN.has(w) || COMMON_ENDING.test(w)) return match;
    const before = text.slice(0, at);
    // The start of a sentence has a capital anyway, so there it says nothing.
    if (/(?:^|[.!?…:]["'”’)]*\s+|\n\s*)["'“‘(]*$/u.test(before)) return match;
    // Next to another name it is part of a longer one ("Peter Flasser"): somebody else.
    if (isName(/(\p{L}+) $/u.exec(before)?.[1]) || isName(/^ (\p{L}+)/u.exec(text.slice(at + match.length))?.[1])) {
      return match;
    }
    const hits = single.filter((s) => soundsLike(s, match));
    return hits.length === 1 ? hits[0]! : match;
  });
}
