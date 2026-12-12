// Test tiers (SPEC §8.2). The file name picks the tier:
//   *.test.ts(x)          unit        (everything below that is not one of the others)
//   *.contract.test.ts    contract
//   *.engine.test.ts      engine      (real engines; Windows CI and locally)
//   *.local.test.ts       local       (real shortcut, paste, microphone; opt-in)
//   *.packaged.test.ts    packaged    (the build:dir output)
// Playwright owns *.e2e.ts (playwright.config.ts). Every project blocks non-loopback network (SPEC §3.7).
import { defineConfig } from 'vitest/config';

const SOURCES = ['packages/*/src/**', 'test-support/**', 'e2e/**', 'eslint-rules/**', 'scripts/**'];
const TIERS = {
  contract: '**/*.contract.test.ts',
  engine: '**/*.engine.test.ts',
  local: '**/*.local.test.ts',
  packaged: '**/*.packaged.test.ts',
} as const;
const setupFiles = ['test-support/network-block-setup.ts'];
const exclude = ['**/node_modules/**', '**/dist/**', '**/release/**', 'test-support/lint-fixtures/**'];

function tier(name: keyof typeof TIERS, extra: { testTimeout?: number } = {}) {
  return {
    test: {
      name,
      include: SOURCES.map((s) => `${s.replace('/**', '')}/${TIERS[name]}`),
      exclude,
      setupFiles,
      environment: 'node',
      // Empty tiers (contract, engine, local until S3/S11/S24) pass via --passWithNoTests in their npm scripts;
      // test:packaged never does.
      ...extra,
    },
  };
}

export default defineConfig({
  test: {
    allowOnly: false,
    coverage: {
      provider: 'v8',
      reporter: ['text-summary'],
      reportsDirectory: 'coverage',
      include: ['packages/core/src/**/*.ts'],
      // Types and contract suites are exercised by test:contract, not the unit tier.
      exclude: ['**/*.test.ts', '**/*.d.ts', 'packages/core/src/contracts/**'],
      thresholds: {
        'packages/core/src/**': { lines: 90, branches: 85 },
      },
    },
    projects: [
      {
        test: {
          name: 'unit',
          include: SOURCES.map((s) => `${s.replace('/**', '')}/**/*.test.{ts,tsx}`),
          exclude: [...exclude, ...Object.values(TIERS)],
          setupFiles,
          environment: 'node',
        },
      },
      tier('contract'),
      tier('engine', { testTimeout: 120_000 }),
      tier('local', { testTimeout: 60_000 }),
      tier('packaged', { testTimeout: 60_000 }),
    ],
  },
});
