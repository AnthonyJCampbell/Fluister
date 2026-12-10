// lint-as: e2e/fixture/fixture.e2e.ts
// expect: fluister/no-focused-tests=3
import { test } from '@playwright/test';

test.describe.only('focused', () => undefined);
test.skip('skipped', () => undefined);
test.fixme('fixme', () => undefined);
