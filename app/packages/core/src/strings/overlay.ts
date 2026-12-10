// SPEC §5.7: user-facing text for the overlay (owner S17). Messages themselves come from messages.ts.
import type { StringTable } from './types';

export const overlay = {
  recording: 'Recording',
  writing: 'Writing…',
  writingPercent: 'Writing… {percent}%',
  language: { en: 'EN', nl: 'NL', auto: 'AUTO' },
} as const satisfies StringTable;
