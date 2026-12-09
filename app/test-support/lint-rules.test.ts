// Every Fluister lint rule is proven by fixture files (SPEC §2, §3.2, §5.1, §5.7, §8.2; S2 Done when).
// Each fixture names the path it is linted as (rules depend on where a file lives) and the exact number of
// errors it must produce per rule; "expect: none" fixtures must produce no Fluister errors at all.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';
import { APP_DIR } from './paths';

const FIXTURES = path.join(APP_DIR, 'test-support', 'lint-fixtures');

interface Fixture {
  file: string;
  lintAs: string;
  expected: Record<string, number>;
  code: string;
}

function readFixtures(): Fixture[] {
  return readdirSync(FIXTURES)
    .filter((f) => /\.tsx?$/.test(f))
    .sort()
    .map((file) => {
      const code = readFileSync(path.join(FIXTURES, file), 'utf8');
      const lintAs = /^\/\/ lint-as: (\S+)$/m.exec(code)?.[1];
      const expectLines = [...code.matchAll(/^\/\/ expect: (.+)$/gm)].map((m) => m[1]!.trim());
      if (!lintAs || expectLines.length === 0) throw new Error(`${file}: missing lint-as or expect header`);
      const expected: Record<string, number> = {};
      for (const line of expectLines) {
        if (line === 'none') continue;
        const [rule, count] = line.split('=');
        expected[rule!] = Number(count);
      }
      return { file, lintAs, expected, code };
    });
}

const fixtures = readFixtures();
let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({ cwd: APP_DIR, overrideConfigFile: path.join(APP_DIR, 'eslint.config.mjs') });
});

describe('lint rules proven by fixtures', () => {
  it('has a failing fixture for every rule S2 must prove', () => {
    const proven = new Set(fixtures.flatMap((f) => Object.keys(f.expected).filter((r) => f.expected[r]! > 0)));
    for (const rule of [
      'fluister/import-boundaries', // core import ban (and platform/engines → core)
      'fluister/no-network-imports', // http import ban
      'fluister/no-crash-reporter',
      'fluister/no-hex-colours',
      'fluister/no-jsx-string-literals',
      'fluister/no-focused-tests', // .only (and .skip outside test:local)
    ]) {
      expect(proven, rule).toContain(rule);
    }
  });

  it.each(fixtures.map((f) => [f.file, f] as const))('%s', async (_name, fixture) => {
    const [result] = await eslint.lintText(fixture.code, {
      filePath: path.join(APP_DIR, fixture.lintAs),
      warnIgnored: true,
    });
    const messages = result!.messages;
    expect(
      messages.filter((m) => m.fatal),
      'parse errors',
    ).toEqual([]);
    const counts: Record<string, number> = {};
    for (const m of messages) {
      if (m.ruleId?.startsWith('fluister/')) counts[m.ruleId] = (counts[m.ruleId] ?? 0) + 1;
    }
    expect(counts, JSON.stringify(messages.map((m) => `${m.line}: ${m.ruleId} ${m.message}`))).toEqual(
      fixture.expected,
    );
  });

  it('lints the real code base with the same config (the fixtures are not a separate rule set)', async () => {
    const config = (await eslint.calculateConfigForFile(path.join(APP_DIR, 'packages/core/src/index.ts'))) as {
      rules: Record<string, unknown>;
    };
    for (const rule of [
      'fluister/import-boundaries',
      'fluister/no-network-imports',
      'fluister/no-crash-reporter',
      'fluister/no-hex-colours',
      'fluister/no-jsx-string-literals',
      'fluister/no-focused-tests',
    ]) {
      expect(config.rules[rule], rule).toEqual([2]);
    }
  });
});
