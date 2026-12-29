// The word list's rules (D39), apart from the page so they can be tested without a browser. The page shows one row per
// word; the settings hold one entry per wrong spelling, or one with an empty `heard` for a word that has none.
import type { WordEntry } from '@fluister/core/contracts/settings';

/** As in the settings schema (§4.10). */
export const WORD_MAX = 64;
export const WORDS_MAX = 200;

export interface WordRow {
  write: string;
  /** What Fluister wrote instead, in the order it was added. */
  heard: string[];
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const fits = (s: string): boolean => s !== '' && s.length <= WORD_MAX;

export function rows(words: readonly WordEntry[]): WordRow[] {
  const out: WordRow[] = [];
  for (const w of words) {
    let row = out.find((r) => r.write === w.write);
    if (row === undefined) out.push((row = { write: w.write, heard: [] }));
    if (w.heard !== '') row.heard.push(w.heard);
  }
  return out;
}

/** The list with a word added. A word that is there in other capitals takes the new spelling. null: nothing to add. */
export function addWord(words: readonly WordEntry[], word: string): WordEntry[] | null {
  const write = word.trim();
  if (!fits(write) || words.some((w) => w.write === write)) return null;
  if (words.some((w) => same(w.write, write))) return words.map((w) => (same(w.write, write) ? { ...w, write } : w));
  return words.length >= WORDS_MAX ? null : [...words, { heard: '', write }];
}

/** The list with one more wrong spelling for a word. One spelling belongs to one word: the last one given wins. */
export function addHeard(words: readonly WordEntry[], write: string, spelling: string): WordEntry[] | null {
  const heard = spelling.trim().replace(/\s+/g, ' ');
  if (!fits(heard) || same(heard, write)) return null;
  if (words.some((w) => w.write === write && same(w.heard, heard))) return null;
  const rest = words.filter((w) => !same(w.heard, heard) && !(w.write === write && w.heard === ''));
  if (rest.length >= WORDS_MAX) return null;
  const at = words.findIndex((w) => w.write === write);
  const before = words.slice(0, Math.max(at, 0)).filter((w) => rest.includes(w)).length;
  const own = rest.filter((w) => w.write === write).length;
  return [...rest.slice(0, before + own), { heard, write }, ...rest.slice(before + own)];
}

export const removeWord = (words: readonly WordEntry[], write: string): WordEntry[] =>
  words.filter((w) => w.write !== write);
