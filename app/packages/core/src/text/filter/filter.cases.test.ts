import { describe, expect, it } from 'vitest';
import type { Segment } from '../../contracts/engine';
import { filterTranscript } from './filter';

// Hallucinations commonly produced by whisper models on silence or noise, written out by hand from
// widely reported behaviour. TODO(S1a): add the engine's real silence output once the bench report exists.
interface Case {
  name: string;
  segments: Array<string | Segment>;
  speechMs: number | null;
  expected: string;
}

const cases: Case[] = [
  { name: 'Amara credit (English)', segments: ['Subtitles by the Amara.org community'], speechMs: 0, expected: '' },
  { name: 'Amara credit (Dutch)', segments: ['Ondertiteld door de Amara.org gemeenschap'], speechMs: 0, expected: '' },
  {
    name: 'Dutch ondertiteling door',
    segments: [' Ondertiteling door Stichting Ondertitels'],
    speechMs: 500,
    expected: '',
  },
  { name: 'Thank you on a blip', segments: [' Thank you.'], speechMs: 400, expected: '' },
  { name: 'Thanks for watching', segments: [' Thanks for watching!'], speechMs: 900, expected: '' },
  { name: 'Thank you for watching', segments: [' Thank you for watching.'], speechMs: 1200, expected: '' },
  { name: 'Lone "you"', segments: [' you'], speechMs: 300, expected: '' },
  { name: 'Bedankt voor het kijken', segments: [' Bedankt voor het kijken!'], speechMs: 1000, expected: '' },
  { name: 'Dank u wel', segments: [' Dank u wel.'], speechMs: 700, expected: '' },
  { name: 'Dank je wel', segments: [' Dank je wel.'], speechMs: 700, expected: '' },
  { name: 'Blank audio marker', segments: ['[BLANK_AUDIO]'], speechMs: 0, expected: '' },
  { name: 'Music marker', segments: [' [Music]'], speechMs: 0, expected: '' },
  { name: 'Music notes', segments: [' ♪♪♪ '], speechMs: 0, expected: '' },
  { name: 'Applause in parentheses', segments: [' (applause)'], speechMs: 0, expected: '' },
  { name: 'Sigh in asterisks', segments: [' *sighs*'], speechMs: 0, expected: '' },
  {
    name: 'Confident no-speech segment',
    segments: [{ text: ' Okay.', noSpeechProb: 0.82, avgLogprob: -1.4 }],
    speechMs: 200,
    expected: '',
  },
  {
    name: 'Looping "I\'m going to" hallucination',
    segments: [" I'm going to I'm going to I'm going to I'm going to I'm going to"],
    speechMs: 3000,
    expected: "I'm going to",
  },
  {
    name: 'Looping single word',
    segments: [' the the the the the the the the the'],
    speechMs: 3000,
    expected: 'the',
  },
  {
    name: 'Real sentence, then credit line',
    segments: [' Please send the report today.', ' Subtitles by the Amara.org community'],
    speechMs: 4000,
    expected: 'Please send the report today.',
  },
  {
    name: 'Real thanks in a long dictation is kept',
    segments: [' Thank you', ' for sending the files yesterday.'],
    speechMs: 5000,
    expected: 'Thank you for sending the files yesterday.',
  },
  {
    name: 'Dutch sentence is untouched',
    segments: [' Ik heb de ideeën besproken in het café.'],
    speechMs: 4000,
    expected: 'Ik heb de ideeën besproken in het café.',
  },
];

describe('filter: hallucination cases', () => {
  it('has at least 15 cases', () => {
    expect(cases.length).toBeGreaterThanOrEqual(15);
  });
  it.each(cases)('$name', ({ segments, speechMs, expected }) => {
    const result = filterTranscript({
      language: 'en',
      speechMs,
      segments: segments.map((s) => (typeof s === 'string' ? { text: s } : s)),
    });
    expect(result).toBe(expected);
  });
});
