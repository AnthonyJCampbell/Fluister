// lint-as: packages/core/src/dictation/machine.test.ts
// expect: fluister/no-focused-tests=10
import { describe, expect, it, test } from 'vitest';

describe.only('focused suite', () => {
  it.only('focused test', () => expect(1).toBe(1));
  test.only('focused test', () => expect(1).toBe(1));
  it.skip('skipped test', () => expect(1).toBe(1));
  it.skipIf(true)('conditionally skipped', () => expect(1).toBe(1));
  it.todo('placeholder');
  describe.skip('skipped suite', () => undefined);
  describe.only.each([1])('focused each %i', () => undefined);
});
fit('jasmine focus', () => undefined);
xit('jasmine skip', () => undefined);

declare function fit(name: string, fn: () => void): void;
declare function xit(name: string, fn: () => void): void;
