// SPEC §4.5: joins the engine's pieces into one text. Pure; no Node or Electron imports.
//
// The engine hears each piece on its own, so it starts every piece with a capital and often ends it with a full stop,
// also when the cut fell in the middle of a sentence. It also writes every "um". This step repairs that while the cuts
// are still known. When it is not sure, it changes nothing: a stray capital is a smaller fault than a changed word.
import {
  BASE_VERBS,
  BE,
  CLAUSE_STARTS,
  COMMON_ENDING,
  COMMON_WORDS,
  MODALS,
  NEVER_LAST,
  PRONOUNS,
  QUESTION_WORDS,
  REPEATABLE,
  SUBJECTS,
} from './common';

export interface Piece {
  text: string;
  /** Silence before this piece (ms). null: the engine split here by itself, so this is no cut of ours. */
  pauseMs: number | null;
}

export interface JoinOptions {
  /** Take out fillers and repeats, and repair the text around cuts. */
  tidy: boolean;
  /** Start a new paragraph after a long pause that follows a finished sentence. */
  paragraphs: boolean;
}

/** A pause at least this long may start a paragraph… */
export const PARAGRAPH_PAUSE_MS = 2500;
/** …when the paragraph so far has at least this many words. */
export const PARAGRAPH_MIN_WORDS = 50;

interface Token {
  /** The word with its punctuation. */
  text: string;
  /** Silence at the cut before this word (ms), or null when there is no cut. */
  cut: number | null;
}

const FILLER = /^(?:u+m+|u+h+m*|erm+|e+hm+|eh|euh+m*)$/i;
const SENTENCE_END = /[.!?…]["'”’)]*$/u;
const ELLIPSIS = /(?:\.{3,}|…)$/u;
const TRAILING = /[^\p{L}\p{N}]+$/u;
const ABBREVIATION = /^(?:etc|enz|vs|bijv|dr|mr|mrs|ms)\.$/i;
const PLAIN_LOWER = /^\p{Ll}[\p{L}'’]*[,;:.!?]*$/u;

const core = (word: string): string => word.replace(/^[^\p{L}\p{N}]+/u, '').replace(TRAILING, '');
const lower = (word: string): string => core(word).toLowerCase().replace(/’/g, "'");
const trailing = (word: string): string => TRAILING.exec(word)?.[0] ?? '';
const withoutTrailing = (word: string): string => word.replace(TRAILING, '');

/** "um", "uh," "Eh." but not "UM", "uh-huh" or "eh?" (a real question). */
function isFiller(word: string): boolean {
  const c = core(word);
  return FILLER.test(c) && !/^\p{Lu}{2}/u.test(c) && !word.includes('?') && !/[\p{L}\p{N}]/u.test(word.replace(c, ''));
}

function capitalise(word: string): string {
  if (!PLAIN_LOWER.test(word)) return word;
  if (/^ij/.test(word)) return `IJ${word.slice(2)}`;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function decapitalise(word: string): string {
  return word.replace(/^([^\p{L}]*)(IJ(?=\p{Ll})|\p{Lu})/u, (_m, lead: string, c: string) => lead + c.toLowerCase());
}

/** What the dictation itself says about a word's case: seen in the middle of a sentence, away from a cut. */
interface Evidence {
  names: ReadonlySet<string>;
  ordinary: ReadonlySet<string>;
}

function gatherEvidence(tokens: readonly Token[]): Evidence {
  const names = new Set<string>();
  const ordinary = new Set<string>();
  tokens.forEach((t, i) => {
    const c = core(t.text);
    if (/^\p{Ll}/u.test(c)) ordinary.add(lower(t.text));
    else if (/^\p{Lu}/u.test(c) && i > 0 && t.cut === null && !SENTENCE_END.test(tokens[i - 1]!.text)) {
      names.add(lower(t.text));
    }
  });
  return { names, ordinary };
}

/** Whether the capital of a word right after a cut may go. */
function capitalIsFromTheCut(word: string, next: string | undefined, evidence: Evidence): boolean {
  const c = core(word);
  if (!/^(?:\p{Lu}|IJ)[\p{Ll}'’]*$/u.test(c)) return false; // digits, acronyms, McDonald
  if (c === 'A' && word !== c) return false; // "option A."
  // Two capitals in a row are a name, also when its first word is an ordinary one ("New York").
  if (word === c && next !== undefined && /^\p{Lu}/u.test(core(next)) && !/^I(?:$|['’])/.test(core(next))) return false;
  const w = lower(word);
  if (w === 'i' || w.startsWith("i'")) return false;
  if (evidence.names.has(w)) return false;
  if (evidence.ordinary.has(w) || COMMON_WORDS.has(w)) return true;
  if (COMMON_WORDS.has(w.replace(/'(?:s|re|ve|ll|d|t)$/, ''))) return true;
  return w.length >= 7 && COMMON_ENDING.test(w);
}

export function joinPieces(pieces: readonly Piece[], options: JoinOptions): string {
  let tokens: Token[] = [];
  for (const piece of pieces) {
    const words = piece.text.split(/\s+/).filter((w) => w !== '');
    words.forEach((text, i) => tokens.push({ text, cut: i === 0 && tokens.length > 0 ? piece.pauseMs : null }));
  }
  if (options.tidy) {
    const evidence = gatherEvidence(tokens);
    dropStopsBeforeSmallLetters(tokens);
    tokens = removeFillers(tokens);
    tokens = removeRepeats(tokens);
    repairCuts(tokens, evidence);
  }
  return render(tokens, options.paragraphs);
}

/**
 * A piece that starts with a small letter: the engine heard that the sentence was not finished, so the full stop it
 * put before the cut is wrong. Before the fillers go: in "truth. Uh ¦ lot of" the small letter follows the "Uh".
 */
function dropStopsBeforeSmallLetters(tokens: Token[]): void {
  for (let i = 1; i < tokens.length; i++) {
    const prev = tokens[i - 1]!;
    const t = tokens[i]!;
    if (t.cut === null || !PLAIN_LOWER.test(t.text) || !/[^.]\.$/.test(prev.text)) continue;
    if (/\.\p{L}+\.$/u.test(prev.text) || ABBREVIATION.test(prev.text)) continue; // "p.m.", "etc."
    prev.text = prev.text.slice(0, -1);
  }
}

/** "at eight PM Uh This is": inside a piece, a capital filler and then an ordinary word with a capital start a sentence. */
function startsSentence(filler: Token, next: Token | undefined): boolean {
  if (filler.cut !== null || next === undefined || next.cut !== null) return false;
  if (!/^\p{Lu}/u.test(filler.text) || !/^\p{Lu}\p{Ll}/u.test(next.text)) return false;
  return COMMON_WORDS.has(lower(next.text));
}

/** Two cuts next to each other (a piece was only a filler) are one, with their pauses added. */
const addCuts = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : a + b);

function removeFillers(tokens: readonly Token[]): Token[] {
  const out: Token[] = [];
  let cut: number | null = null;
  let removed = false;
  tokens.forEach((t, i) => {
    if (isFiller(t.text)) {
      const p = trailing(t.text);
      const prev = out[out.length - 1];
      if (prev !== undefined && !SENTENCE_END.test(prev.text)) {
        // "I think um. Then": the sentence still ends. "whether, uh, the": the comma was only there for the "uh".
        if (SENTENCE_END.test(p)) prev.text = withoutTrailing(prev.text) + p;
        else if (startsSentence(t, tokens[i + 1])) prev.text = `${withoutTrailing(prev.text)}.`;
        else if (prev.text.endsWith(',') && REPEATABLE_OR_LINK(lower(prev.text))) prev.text = prev.text.slice(0, -1);
      }
      cut = addCuts(cut, t.cut);
      removed = true;
      return;
    }
    const next: Token = { text: t.text, cut: addCuts(cut, t.cut) };
    const prev = out[out.length - 1];
    if (removed && (prev === undefined || SENTENCE_END.test(prev.text))) next.text = capitalise(next.text);
    if (prev === undefined) next.cut = null;
    out.push(next);
    cut = null;
    removed = false;
  });
  return out;
}

const REPEATABLE_OR_LINK = (w: string): boolean =>
  REPEATABLE.has(w) || NEVER_LAST.has(w) || w === 'whether' || w === 'that';

/** "and and", "I I've" and "w weighed": the first try goes, the word stays. */
function removeRepeats(tokens: readonly Token[]): Token[] {
  const out: Token[] = [];
  for (const t of tokens) {
    const prev = out[out.length - 1];
    if (prev !== undefined && prev.text === core(prev.text)) {
      const a = lower(prev.text);
      const b = lower(t.text);
      if (a === b && REPEATABLE.has(a)) {
        prev.text += t.text.slice(t.text.indexOf(core(t.text)) + core(t.text).length);
        continue;
      }
      const before = out[out.length - 2]?.text ?? '';
      const cutOff =
        /^[b-df-hj-np-tv-xz]{1,2}$/.test(prev.text) &&
        b.length >= a.length + 2 &&
        b.startsWith(a) &&
        !/\d$/.test(before);
      if ((a === 'i' && /^i'/.test(b)) || cutOff) {
        out[out.length - 1] = { text: t.text, cut: addCuts(prev.cut, t.cut) };
        continue;
      }
    }
    out.push({ ...t });
  }
  return out;
}

function repairCuts(tokens: Token[], evidence: Evidence): void {
  let sentenceStart = 0;
  for (let i = 1; i < tokens.length; i++) {
    const prev = tokens[i - 1]!;
    const t = tokens[i]!;
    if (t.cut !== null && ELLIPSIS.test(prev.text)) prev.text = prev.text.replace(ELLIPSIS, '');
    else if (/[^.]\.$/.test(prev.text) && stopIsFromTheCut(tokens, sentenceStart, i))
      prev.text = prev.text.slice(0, -1);
    else if (SENTENCE_END.test(prev.text)) {
      sentenceStart = i;
      continue;
    } else if (t.cut === null) continue;
    if (capitalIsFromTheCut(t.text, tokens[i + 1]?.text, evidence)) t.text = decapitalise(t.text);
  }
}

/** Whether the full stop before word `i` cannot be the end of a sentence. */
function stopIsFromTheCut(tokens: readonly Token[], sentenceStart: number, i: number): boolean {
  const last = withoutTrailing(tokens[i - 1]!.text);
  if (NEVER_LAST.has(last)) return true;
  if (tokens[i]!.cut === null) return false;
  const before = i - 2 >= sentenceStart ? lower(tokens[i - 2]!.text) : '';
  if (before === '') return false;
  if (CLAUSE_STARTS.has(before) && SUBJECTS.has(last.toLowerCase())) return true;
  const asks = tokens.slice(sentenceStart, i - 1).some((t) => QUESTION_WORDS.has(lower(t.text)));
  if (MODALS.has(last)) return BASE_VERBS.has(lower(tokens[i]!.text));
  // Not "to", "of" or "for": sentences end on those ("the place I want to go to.").
  return BE.has(last) && !asks && !PRONOUNS.has(before);
}

function render(tokens: readonly Token[], paragraphs: boolean): string {
  let out = '';
  let words = 0;
  tokens.forEach((t, i) => {
    if (i > 0) {
      const breakHere =
        paragraphs &&
        t.cut !== null &&
        t.cut >= PARAGRAPH_PAUSE_MS &&
        words >= PARAGRAPH_MIN_WORDS &&
        SENTENCE_END.test(tokens[i - 1]!.text) &&
        /^[\p{Lu}\p{N}]/u.test(core(t.text));
      out += breakHere ? '\n\n' : ' ';
      if (breakHere) words = 0;
    }
    out += t.text;
    words++;
  });
  return out;
}
