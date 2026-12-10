// lint-as: packages/platform/src/windows/hotkeys/hotkeys.local.test.ts
// expect: none
// test:local may skip (it reports ENVIRONMENT-SKIPPED); plain tests skip through the context, never .skip.
import { it } from 'vitest';

it.skipIf(process.platform !== 'win32')('real shortcut', () => undefined);
it('needs a fixture', (ctx) => {
  ctx.skip('ENVIRONMENT-SKIPPED: fixture missing');
});
