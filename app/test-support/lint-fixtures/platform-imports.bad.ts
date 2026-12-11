// lint-as: packages/platform/src/windows/fixture.ts
// expect: fluister/import-boundaries=3
import { engine } from '@fluister/engines';
import { app } from '@fluister/desktop/src/main/app';
import { x } from '../../../core/src/index';

export const used = [engine, app, x];
