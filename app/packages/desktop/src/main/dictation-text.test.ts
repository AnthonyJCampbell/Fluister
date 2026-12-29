// D39: how the text steps are wired together (SPEC §4.5, §4.6, §4.6a, §4.6b).
import { defaultSettings } from '@fluister/core/settings/defaults';
import { describe, expect, it } from 'vitest';
import { formatDictation, joinOptions, pipelineFilter } from './app';

const text = { ...defaultSettings.text, trailingSpace: false };
const input = (parts: string[], pausesMs?: (number | null)[]) => ({
  segments: parts.map((t) => ({ text: t })),
  speechMs: 20_000,
  audioMs: 30_000,
  ...(pausesMs === undefined ? {} : { pausesMs }),
});

describe('pipelineFilter with the tidy join', () => {
  const on = { tidy: true, paragraphs: true };
  it('repairs the text around our cuts', () => {
    expect(pipelineFilter(input(['I put it on the', 'Um', 'Table.'], [0, 900, 900]), on).text).toBe(
      'I put it on the table.',
    );
  });
  it('matches each pause to its segment when a segment before it is dropped', () => {
    const long = `${Array.from({ length: 60 }, (_, i) => `w${i}`).join(' ')}.`;
    const out = pipelineFilter(input(['[noise]', 'First.', long, 'Next idea.'], [0, 9000, 0, 9000]), on).text;
    expect(out).toBe(`First. ${long}\n\nNext idea.`);
  });
  it('without pauses, or switched off, it only joins', () => {
    expect(pipelineFilter(input(['on the', 'Table.']), on).text).toBe('on the Table.');
    expect(pipelineFilter(input(['um on the', 'Table.'], [0, 900])).text).toBe('um on the Table.');
  });
  it('a dictation of only fillers is no speech', () => {
    expect(pipelineFilter(input(['Um.', 'Uh.'], [0, 900]), on).text).toBe('');
  });
});

describe('joinOptions', () => {
  it('never adds a paragraph when the text is typed: a line break is sent as Enter', () => {
    const typed = { ...defaultSettings, paste: { ...defaultSettings.paste, method: 'type' as const } };
    expect(joinOptions(typed)).toEqual({ tidy: true, paragraphs: false });
    expect(joinOptions(defaultSettings)).toEqual({ tidy: true, paragraphs: true });
  });
});

describe('formatDictation', () => {
  it('numbers, then the formatter, then the word list', () => {
    const words = [{ heard: 'flow ster', write: 'fluister' }];
    expect(formatDictation('it is twenty twenty seven. flow ster works', { ...text, words })).toBe(
      'It is 2027. fluister works',
    );
  });
  it('keeps the blank line of a paragraph', () => {
    expect(formatDictation('One.\n\nTwo.', text)).toBe('One.\n\nTwo.');
  });
  it('each step can be switched off', () => {
    expect(formatDictation('at sixteen thirty six', { ...text, numbers: false, format: false })).toBe(
      'at sixteen thirty six',
    );
  });
});
