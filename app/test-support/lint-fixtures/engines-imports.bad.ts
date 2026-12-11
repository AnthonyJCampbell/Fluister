// lint-as: packages/engines/src/whisper/fixture.ts
// expect: fluister/import-boundaries=2
import { platform } from '@fluister/platform';
import { desktop } from '@fluister/desktop';

export const used = [platform, desktop];
