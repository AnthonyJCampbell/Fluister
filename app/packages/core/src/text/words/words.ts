// SPEC §4.6b: the personal word list. Pure. Runs last, so the formatter cannot change what it wrote.
import type { WordEntry } from '../../contracts/settings';
import { COMMON_WORDS } from '../tidy/common';

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Not inside a longer word, an address, a file name or a path. */
const START = '(?<![\\p{L}\\p{N}@/\\\\_]|[\\p{L}\\p{N}][-.])';
const END = '(?![\\p{L}\\p{N}@/\\\\_]|[-.][\\p{L}\\p{N}])';

/** "GitHub" → Git, Hub; "Visual Studio" → Visual, Studio. */
const parts = (s: string): string[] => s.split(/[\s-]+|(?<=\p{Ll})(?=\p{Lu})/u).filter((p) => p !== '');

/**
 * Whether a word is also corrected in other capitals and spacing without a `heard`. Not "US" or "Will": every "us" and
 * "will" would become a name.
 */
export function fixesItself(write: string): boolean {
  const letters = write.replace(/[^\p{L}\p{N}]/gu, '');
  return letters.length >= 3 && !COMMON_WORDS.has(write.trim().toLowerCase());
}

/** How an entry can turn up in the text: what was heard, and the word itself in other capitals or spacing. */
function patterns(entry: WordEntry): string[] {
  const out: string[] = [];
  const heard = entry.heard.trim();
  if (heard !== '')
    out.push(
      heard
        .split(/[\s-]+/)
        .map(escapeRe)
        .join('[ -]+'),
    );
  if (fixesItself(entry.write)) out.push(parts(entry.write).map(escapeRe).join('[ -]?'));
  return out;
}

/** Writes the listed words as the person wants them. One pass, longest first, so a result is never replaced again. */
export function applyWords(text: string, words: readonly WordEntry[]): string {
  const rules = words
    .filter((w) => w.write.trim() !== '')
    .flatMap((w) => patterns(w).map((source) => ({ source, write: w.write.trim() })))
    .sort((a, b) => b.source.length - a.source.length);
  if (rules.length === 0) return text;
  const re = new RegExp(`${START}(?:${rules.map((r) => `(${r.source})`).join('|')})${END}`, 'giu');
  return text.replace(re, (match: string, ...groups: unknown[]) => {
    const i = groups.slice(0, rules.length).findIndex((g) => g !== undefined);
    return rules[i]?.write ?? match;
  });
}
