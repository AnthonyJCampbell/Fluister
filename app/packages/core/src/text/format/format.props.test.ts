// SPEC §4.6 properties: idempotent; URLs, emails and versions preserved.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { format, type FormatSettings } from './format';

const settingsArb: fc.Arbitrary<FormatSettings> = fc.record({
  format: fc.boolean(),
  spokenCommands: fc.boolean(),
  trailingSpace: fc.boolean(),
  spokenPunctuation: fc.boolean(),
});

const wordsArb = fc
  .array(
    fc.constantFrom(
      'hello',
      'World',
      'new',
      'line',
      'paragraph',
      'period',
      'comma',
      'punt',
      '.',
      ',',
      '?',
      '!',
      'e.g.',
      'etc.',
      'the',
      'trial',
      ' ',
      '\n',
      'v1.2.3',
      'dubbele',
      'nieuwe',
      'regel',
    ),
    { maxLength: 14 },
  )
  .map((w) => w.join(' '));

const label = fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/);
const urlArb = fc
  .tuple(label, label, fc.constantFrom('com', 'nl', 'org'), fc.array(label, { maxLength: 3 }))
  .map(([a, b, tld, path]) => `https://${a}.${b}.${tld}${path.map((p) => `/${p}`).join('')}`);
const emailArb = fc.tuple(label, label, fc.constantFrom('com', 'nl')).map(([a, b, t]) => `${a}@${b}.${t}`);
const versionArb = fc
  .tuple(fc.nat(30), fc.nat(30), fc.nat(30), fc.boolean())
  .map(([a, b, c, v]) => `${v ? 'v' : ''}${a}.${b}.${c}`);

describe('format (properties)', () => {
  it('is idempotent', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ maxLength: 60 }), wordsArb), settingsArb, (text, s) => {
        const once = format(text, s);
        expect(format(once, s)).toBe(once);
      }),
      { numRuns: 500 },
    );
  });

  it.each([
    ['URL', urlArb],
    ['email', emailArb],
    ['version', versionArb],
  ])('keeps a %s unchanged', (_n, arb) => {
    fc.assert(
      fc.property(wordsArb, arb, wordsArb, settingsArb, (before, span, after, s) => {
        expect(format(`${before} ${span} ${after}`, s)).toContain(span);
      }),
      { numRuns: 300 },
    );
  });
});
