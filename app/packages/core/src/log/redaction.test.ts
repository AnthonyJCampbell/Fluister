import { describe, expect, it } from 'vitest';
import { allowlistFields, makeHomeScrubber, stackFrames } from './redact';

const HOME = 'C:\\Users\\jan';
const scrub = makeHomeScrubber(HOME);

describe('home scrubber', () => {
  it('replaces the home folder in both slash styles and any case', () => {
    expect(scrub('C:\\Users\\jan\\AppData\\x.log')).toBe('~\\AppData\\x.log');
    expect(scrub('c:/users/JAN/Documents')).toBe('~/Documents');
  });
  it('does not touch a longer folder name that merely starts the same', () => {
    expect(scrub('C:\\Users\\janet\\x')).toBe('C:\\Users\\janet\\x');
  });
  it('is a no-op without a home folder', () => {
    expect(makeHomeScrubber(undefined)('abc')).toBe('abc');
  });
});

describe('allowlist', () => {
  it('drops fields that are not allowed for the event', () => {
    const out = allowlistFields('recording_started', { dictationId: 'd1', fallback: false, text: 'secret' }, scrub);
    expect(out).toEqual({ dictationId: 'd1', fallback: false });
  });
  it('drops non-primitive values and non-finite numbers', () => {
    const out = allowlistFields('engine_selftest', { ok: { a: 1 }, ms: Number.NaN, cpuVariant: 'avx2' }, scrub);
    expect(out).toEqual({ cpuVariant: 'avx2' });
  });
  it('scrubs the home folder inside values', () => {
    expect(allowlistFields('hotkey_failed', { error: 'C:\\Users\\jan\\x' }, scrub)).toEqual({ error: '~\\x' });
  });
});

describe('stack frames', () => {
  it('drops a message line that looks like a frame, using the real stack', () => {
    const e = new Error('ok\n    at SECRET');
    const s = stackFrames(e, scrub);
    expect(s).not.toContain('SECRET');
    expect(s).toContain('at ');
  });
  it('keeps frames and never the message line, even a multi-line one', () => {
    const e = new Error('SECRET line one\nSECRET line two');
    e.stack = `Error: SECRET line one\nSECRET line two\n    at f (C:\\Users\\jan\\a.ts:1:1)\n    at g (b.ts:2:2)`;
    const s = stackFrames(e, scrub);
    expect(s).not.toContain('SECRET');
    expect(s).toBe('at f (~\\a.ts:1:1)\nat g (b.ts:2:2)');
  });
  it('is empty for a non-error', () => {
    expect(stackFrames('SECRET', scrub)).toBe('');
  });
});
