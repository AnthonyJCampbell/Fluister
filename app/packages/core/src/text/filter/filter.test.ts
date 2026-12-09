import { describe, expect, it } from 'vitest';
import type { Segment, Transcript } from '../../contracts/engine';
import { filterTranscript } from './filter';

function t(segments: Array<string | Segment>, speechMs: number | null = 10_000): Transcript {
  return {
    language: 'en',
    speechMs,
    segments: segments.map((s) => (typeof s === 'string' ? { text: s } : s)),
  };
}
const run = (segments: Array<string | Segment>, speechMs: number | null = 10_000, audioMs?: number) =>
  filterTranscript(t(segments, speechMs), audioMs);

describe('rule 1: no-speech probability', () => {
  const cases: Array<[string, Segment, string]> = [
    ['dropped when both thresholds are crossed', { text: 'ghost', noSpeechProb: 0.7, avgLogprob: -1.5 }, ''],
    ['kept when noSpeechProb is exactly 0.6', { text: 'ghost', noSpeechProb: 0.6, avgLogprob: -2 }, 'ghost'],
    ['kept when avgLogprob is exactly -1', { text: 'ghost', noSpeechProb: 0.9, avgLogprob: -1 }, 'ghost'],
    ['kept when avgLogprob is high', { text: 'real', noSpeechProb: 0.9, avgLogprob: -0.2 }, 'real'],
    ['kept when noSpeechProb is low', { text: 'real', noSpeechProb: 0.1, avgLogprob: -3 }, 'real'],
    ['skipped when noSpeechProb is missing', { text: 'real', avgLogprob: -3 }, 'real'],
    ['skipped when avgLogprob is missing', { text: 'real', noSpeechProb: 0.99 }, 'real'],
  ];
  it.each(cases)('%s', (_n, seg, expected) => {
    expect(run([seg])).toBe(expected);
  });
  it('only drops the offending segment', () => {
    expect(run(['hello', { text: 'ghost', noSpeechProb: 0.8, avgLogprob: -2 }, 'world'])).toBe('hello world');
  });
});

describe('rule 2: brackets, music notes, whole-segment parentheses', () => {
  const cases: Array<[string, string[], string]> = [
    ['bracket span removed mid-segment', ['hello [music] world'], 'hello world'],
    ['bracket-only segment vanishes', ['[BLANK_AUDIO]', 'hello'], 'hello'],
    ['several bracket spans', ['[a] one [b] two [c]'], 'one two'],
    ['music notes removed', ['♪ la la ♪ hello'], 'la la hello'],
    ['music-only segment vanishes', ['♪♪', 'hi'], 'hi'],
    ['whole-segment parentheses dropped', ['(applause)', 'hello'], 'hello'],
    ['whole-segment parentheses with spaces dropped', ['  (soft music)  ', 'hello'], 'hello'],
    ['parentheses inside a sentence kept', ['call me (maybe) later'], 'call me (maybe) later'],
    ['whole-segment asterisks dropped', ['*sighs*', 'hello'], 'hello'],
    ['asterisks inside a sentence kept', ['this is *really* good'], 'this is *really* good'],
    ['unbalanced bracket kept', ['array[0 is fine'], 'array[0 is fine'],
  ];
  it.each(cases)('%s', (_n, segs, expected) => {
    expect(run(segs)).toBe(expected);
  });
});

describe('rule 3: credit lines', () => {
  const cases: Array<[string, string, string]> = [
    ['amara.org', 'Subtitles made by the Amara.org community', ''],
    ['amara.org in the middle', 'see www.AMARA.ORG for more', ''],
    ['subtitles by', 'Subtitles by the community', ''],
    ['subtitles by, upper case', 'SUBTITLES BY SOMEONE', ''],
    ['ondertiteld door', 'Ondertiteld door de Amara gemeenschap', ''],
    ['ondertiteling door', 'Ondertiteling door Omroep X', ''],
    ['unrelated text kept', 'The subtitles were fine', 'The subtitles were fine'],
  ];
  it.each(cases)('%s', (_n, text, expected) => {
    expect(run([text])).toBe(expected);
  });
  it('drops only the segment containing the marker', () => {
    expect(run(['hello there', 'Subtitles by x', 'goodbye'])).toBe('hello there goodbye');
  });
});

describe('rule 4: stock phrases on short speech', () => {
  const phrases = [
    'thank you',
    'thanks for watching',
    'thank you for watching',
    'you',
    'bedankt',
    'bedankt voor het kijken',
    'dank je wel',
    'dank u wel',
  ];
  it.each(phrases)('"%s" with 1 s of speech is emptied', (p) => {
    expect(run([p], 1000)).toBe('');
  });
  it('ignores case and punctuation', () => {
    expect(run(['Thank you!'], 1000)).toBe('');
    expect(run(['Thank you for watching.'], 1000)).toBe('');
    expect(run(['Dank u wel...'], 1000)).toBe('');
  });
  it('works on the joined text of several segments', () => {
    expect(run(['Thank', 'you.'], 800)).toBe('');
  });
  it('is kept at exactly 1.5 s of speech', () => {
    expect(run(['Thank you'], 1500)).toBe('Thank you');
  });
  it('is kept with long speech', () => {
    expect(run(['Thank you'], 4000)).toBe('Thank you');
  });
  it('falls back to audio duration when speech is unknown', () => {
    expect(run(['Thank you'], null, 1200)).toBe('');
    expect(run(['Thank you'], null, 3000)).toBe('Thank you');
  });
  it('keeps the text when neither duration is known', () => {
    expect(run(['Thank you'], null)).toBe('Thank you');
  });
  it('keeps longer sentences that contain a phrase', () => {
    expect(run(['Thank you very much'], 1000)).toBe('Thank you very much');
  });
});

describe('rule 5: repeated word groups', () => {
  const cases: Array<[string, string, string]> = [
    ['one word, four times', 'no no no no', 'no'],
    ['one word, many times', 'la la la la la la la la', 'la'],
    ['one word, exactly three times is kept', 'no no no', 'no no no'],
    ['two-word group', 'go home go home go home go home', 'go home'],
    ['six-word group', 'a b c d e f a b c d e f a b c d e f a b c d e f', 'a b c d e f'],
    [
      'seven-word group is not collapsed',
      'a b c d e f g a b c d e f g a b c d e f g a b c d e f g',
      'a b c d e f g a b c d e f g a b c d e f g a b c d e f g',
    ],
    ['text around the loop is kept', 'well yes yes yes yes yes indeed', 'well yes indeed'],
    ['case and punctuation ignored when comparing', 'Yes, yes! YES. yes', 'Yes,'],
    ['separate short repeats kept', 'no no yes yes no no', 'no no yes yes no no'],
  ];
  it.each(cases)('%s', (_n, text, expected) => {
    expect(run([text])).toBe(expected);
  });
});

describe('rule 6: join and trim', () => {
  it('joins with single spaces', () => {
    expect(run(['hello', 'world'])).toBe('hello world');
  });
  it('trims and collapses surrounding whitespace', () => {
    expect(run(['  hello  ', '\n world \n'])).toBe('hello world');
  });
  it('returns empty for no segments', () => {
    expect(run([])).toBe('');
  });
  it('returns empty when everything is dropped', () => {
    expect(run(['[music]', '(applause)'])).toBe('');
  });
  it('ignores empty segments', () => {
    expect(run(['', 'hello', '   '])).toBe('hello');
  });
});
