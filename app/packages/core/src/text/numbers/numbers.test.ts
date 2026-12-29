// SPEC §4.6a (D39): spoken numbers.
import { describe, expect, it } from 'vitest';
import { writeNumbers } from './index';

describe('writeNumbers', () => {
  it.each([
    ['the end of twenty twenty seven.', 'the end of 2027.'],
    ['Twenty twenty-five was fine', '2025 was fine'],
    ['in nineteen eighty four', 'in 1984'],
    ['in twenty oh five', 'in 2005'],
    ['by twenty twenty seven', 'by 2027'],
    ['written in two thousand and seventeen,', 'written in 2017,'],
    ['two thousand seventeen', '2017'],
    ['dark at sixteen thirty six', 'dark at 16:36'],
    ['from thirteen fifteen', 'from 13:15'],
    ['at nineteen thirty', 'at 19:30'],
    ['It is eight twenty three PM.', 'It is 8:23 PM.'],
    ['at seven oh five a.m. sharp', 'at 7:05 a.m. sharp'],
    ['from eight PM', 'from 8 PM'],
    ['twelve fifteen pm', '12:15 pm'],
    ['At 1630 tomorrow I need to go', 'At 16:30 tomorrow I need to go'],
    ['We leave at 1845.', 'We leave at 18:45.'],
    ['at 2015 I called', 'at 20:15 I called'],
    ['at 1500 tomorrow', 'at 15:00 tomorrow'],
    ['om 1630 moet ik weg', 'om 16:30 moet ik weg'],
    ['om 1500 uur', 'om 15:00 uur'],
    ['one hundred percent', '100%'],
    ['five per cent of it', '5% of it'],
    ['one hundred and twenty people', '120 people'],
    ['thirteen hundred', '1300'],
    ['five thousand two hundred and ten', '5210'],
    ['the age of forty', 'the age of 40'],
    ['thirty-five minutes', '35 minutes'],
    ['the twenty sixth of December', 'the 26th of December'],
    ['December thirty first', 'December 31st'],
    ['the twenty second of May', 'the 22nd of May'],
    ['a twenty second delay', 'a 20 second delay'],
    ['the thirteenth floor', 'the 13th floor'],
    ['zevenentwintig dagen', '27 dagen'],
    ['tweeëntwintig', '22'],
    ['in tweeduizend zesentwintig', 'in 2026'],
    ['negentienhonderdvijfentachtig', '1985'],
    ['tien procent', '10%'],
    ['honderd procent zeker', '100% zeker'],
    ['zesentwintigste', '26e'],
    ['tweehonderdvijftig euro', '250 euro'],
  ])('%s → %s', (input, want) => expect(writeNumbers(input)).toBe(want));

  it.each([
    'one question and two ideas',
    'a table for four at seven',
    'twelve months',
    'half past eight',
    'at 1650 euros',
    'the price is at 1500.',
    'at 1800 metres',
    'in 1630',
    'by 2027',
    'om 2027 te halen',
    'at 1290',
    'at 1630.50',
    'at 1630-1700',
    'room 1630',
    'which one am I',
    'eight twenty three',
    'three sixty',
    'one twenty',
    'twenty five hundred',
    'a hundred and fifty',
    'a couple of thousand',
    'two and a half',
    'een kop koffie en twee koekjes',
    'de jaren tachtig',
    'twenty-something',
    'the attention of someone',
    'often weighty',
    'visit five.example.com',
    'the first and the second',
    'ten eerste',
    'the roaring twenties',
  ])('leaves %s', (s) => expect(writeNumbers(s)).toBe(s));

  it('changes nothing the second time', () => {
    for (const s of [
      'at sixteen thirty six on December thirty first twenty twenty seven',
      'one hundred percent of forty',
    ]) {
      expect(writeNumbers(writeNumbers(s))).toBe(writeNumbers(s));
    }
  });
});
