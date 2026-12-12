// lint-as: packages/platform/src/windows/hotkeys/hotkeys.local.test.ts
// expect: fluister/no-focused-tests=1
// .only is banned even in test:local.
import { it } from 'vitest';

it.only('real shortcut', () => undefined);
