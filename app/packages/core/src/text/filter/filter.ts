// SPEC §4.5: transcript filter. Pure; no Node or Electron imports.
import type { Segment, Transcript } from '../../contracts/engine';

const CREDIT_MARKERS = ['amara.org', 'subtitles by', 'ondertiteld door', 'ondertiteling door'];

const STOCK_PHRASES = new Set([
  'thank you',
  'thanks for watching',
  'thank you for watching',
  'you',
  'bedankt',
  'bedankt voor het kijken',
  'dank je wel',
  'dank u wel',
]);

const STOCK_PHRASE_MAX_SPEECH_MS = 1500;
const MAX_GROUP_WORDS = 6;
/** A group repeated MORE than this many times in a row is collapsed. */
const MAX_REPEATS = 3;

/** Rule 1. Skipped when either number is missing. */
function isNoSpeech(seg: Segment): boolean {
  if (seg.noSpeechProb === undefined || seg.avgLogprob === undefined) return false;
  return seg.noSpeechProb > 0.6 && seg.avgLogprob < -1;
}

/** Rule 2 for one segment. Returns the cleaned text, '' when nothing is left. */
function stripMarkup(text: string): string {
  const cleaned = text
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/♪/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^\([^()]*\)$/.test(cleaned) || /^\*[^*]*\*$/.test(cleaned)) return '';
  return cleaned;
}

/** Rule 3. */
function isCreditLine(text: string): boolean {
  const lower = text.toLowerCase();
  return CREDIT_MARKERS.some((m) => lower.includes(m));
}

function normaliseWord(word: string): string {
  return word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/** Rule 4 key: lower case, punctuation removed, words separated by one space. */
function phraseKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Rule 5: collapse a group of 1–6 words repeated more than 3 times in a row to one occurrence. */
export function collapseRepeats(text: string): string {
  const words = text.split(/\s+/).filter((w) => w !== '');
  const norm = words.map(normaliseWord);
  const out: string[] = [];
  let i = 0;
  while (i < words.length) {
    let collapsed = false;
    for (let n = 1; n <= MAX_GROUP_WORDS && i + n <= words.length; n++) {
      if (norm.slice(i, i + n).every((w) => w === '')) continue;
      let repeats = 1;
      while (i + (repeats + 1) * n <= words.length && sameGroup(norm, i, i + repeats * n, n)) repeats++;
      if (repeats > MAX_REPEATS) {
        out.push(...words.slice(i, i + n));
        i += repeats * n;
        collapsed = true;
        break;
      }
    }
    if (!collapsed) {
      out.push(words[i] as string);
      i++;
    }
  }
  return out.join(' ');
}

function sameGroup(norm: string[], a: number, b: number, n: number): boolean {
  for (let k = 0; k < n; k++) if (norm[a + k] !== norm[b + k]) return false;
  return true;
}

/**
 * Filters an engine transcript. Returns the cleaned text; '' means no speech (`no_speech`).
 * `audioMs` is the recording length, used by rule 4 only when `transcript.speechMs` is unknown.
 */
export function filterTranscript(transcript: Transcript, audioMs?: number): string {
  const kept: string[] = [];
  for (const seg of transcript.segments) {
    if (isNoSpeech(seg)) continue;
    const text = stripMarkup(seg.text);
    if (text === '') continue;
    if (isCreditLine(text)) continue;
    kept.push(text);
  }

  let joined = kept.join(' ').replace(/\s+/g, ' ').trim();

  const speechMs = transcript.speechMs ?? audioMs;
  if (speechMs !== undefined && speechMs !== null && speechMs < STOCK_PHRASE_MAX_SPEECH_MS) {
    if (STOCK_PHRASES.has(phraseKey(joined))) return '';
  }

  joined = collapseRepeats(joined);
  return joined.trim();
}
