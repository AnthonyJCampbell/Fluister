// The word list's rules (D39), apart from the page so they can be tested without a browser.
import type { WordEntry } from '@fluister/core/contracts/settings';

/** As in the settings schema (§4.10). */
export const WORD_MAX = 64;
export const WORDS_MAX = 200;

/** The list with one entry added; an entry with the same "heard" is replaced. null: nothing to add. */
export function addWord(words: readonly WordEntry[], heard: string, write: string): WordEntry[] | null {
  const entry = { heard: heard.trim(), write: write.trim() };
  if (entry.write === '' || entry.write.length > WORD_MAX || entry.heard.length > WORD_MAX) return null;
  const key = (w: WordEntry): string => (w.heard === '' ? `=${w.write}` : w.heard).toLowerCase();
  const rest = words.filter((w) => key(w) !== key(entry));
  return rest.length >= WORDS_MAX ? null : [...rest, entry];
}
