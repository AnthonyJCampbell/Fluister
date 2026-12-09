// SPEC §4.1: the dictation state machine.
export { createDictationMachine, ENGINE_ERROR_MESSAGE } from './machine';
export type {
  DictationDeps,
  DictationEffect,
  DictationEvent,
  DictationInput,
  DictationMachine,
  DictationState,
} from './types';
