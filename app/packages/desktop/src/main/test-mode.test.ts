import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isTestMode, testPaths } from './test-mode';

describe('isTestMode (SPEC §3.4): FLUISTER_TEST=1 and not packaged', () => {
  // Every FLUISTER_TEST value worth trying × packaged or not. Only exactly "1" on an unpackaged app is test mode.
  const values: [string | undefined, boolean][] = [
    ['1', true],
    [undefined, false],
    ['', false],
    ['0', false],
    ['true', false],
    ['TRUE', false],
    ['yes', false],
    [' 1', false],
    ['1 ', false],
    ['01', false],
    ['2', false],
  ];
  const table = values.flatMap(([value, whenUnpackaged]) => [
    { value, isPackaged: false, expected: whenUnpackaged },
    { value, isPackaged: true, expected: false },
  ]);

  it.each(table)('FLUISTER_TEST=$value, isPackaged=$isPackaged → $expected', ({ value, isPackaged, expected }) => {
    const env = value === undefined ? {} : { FLUISTER_TEST: value };
    expect(isTestMode(env, isPackaged)).toBe(expected);
  });

  it('a packaged build ignores FLUISTER_TEST even with a test root set', () => {
    expect(isTestMode({ FLUISTER_TEST: '1', FLUISTER_TEST_ROOT: path.resolve('/tmp/x') }, true)).toBe(false);
  });

  it('ignores other variables that look similar', () => {
    expect(isTestMode({ fluister_test: '1' }, false)).toBe(false);
    expect(isTestMode({ FLUISTER_TESTS: '1' }, false)).toBe(false);
  });
});

describe('testPaths: every path rooted in FLUISTER_TEST_ROOT', () => {
  it('roots userData, sessionData, logs, temp and crash dumps in the test root', () => {
    const root = path.resolve('/tmp/fluister-e2e-abc');
    const p = testPaths({ FLUISTER_TEST_ROOT: root });
    if ('error' in p) throw new Error(p.error);
    expect(p.root).toBe(root);
    for (const dir of [p.userData, p.sessionData, p.logs, p.temp, p.crashDumps]) {
      expect(path.dirname(dir)).toBe(root);
    }
    expect(new Set([p.userData, p.sessionData, p.logs, p.temp, p.crashDumps]).size).toBe(5);
  });

  it.each([
    [{}, 'FLUISTER_TEST_ROOT is not set'],
    [{ FLUISTER_TEST_ROOT: '' }, 'FLUISTER_TEST_ROOT is not set'],
    [{ FLUISTER_TEST_ROOT: '   ' }, 'FLUISTER_TEST_ROOT is not set'],
    [{ FLUISTER_TEST_ROOT: 'relative/dir' }, 'FLUISTER_TEST_ROOT must be an absolute path'],
  ])('refuses %j', (env, error) => {
    expect(testPaths(env)).toEqual({ error });
  });
});
