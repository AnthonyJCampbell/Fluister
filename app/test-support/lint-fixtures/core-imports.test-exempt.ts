// lint-as: packages/core/src/dictation/machine.test.ts
// expect: none
// Test files are exempt from the import bans (SPEC §3.2).
import fs from 'node:fs';
import { something } from '@fluister/platform';

export const used = [fs, something];
