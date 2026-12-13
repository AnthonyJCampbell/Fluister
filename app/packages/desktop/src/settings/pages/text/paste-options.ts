// Choices for the paste method and delay (SPEC §4.7, §6 `paste.*`).
export type SettableMethod = 'clipboard' | 'shiftInsert' | 'type' | 'copyOnly';
export const PASTE_METHODS: readonly SettableMethod[] = ['clipboard', 'shiftInsert', 'type', 'copyOnly'];
export const DELAY_MIN = 100;
export const DELAY_MAX = 2000;
export const DELAY_STEP = 100;

/** The delay is the wait before the clipboard is put back: only the two clipboard methods use it. */
export const showsDelay = (method: SettableMethod): boolean => method === 'clipboard' || method === 'shiftInsert';
