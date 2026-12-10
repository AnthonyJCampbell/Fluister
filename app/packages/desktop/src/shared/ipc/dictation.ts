// IPC domain `dictation` (owner S16): the state machine's state for windows that show it (§4.1).
import { z } from 'zod';
import { event } from './channel';

export const dictationState = z.enum(['idle', 'recording', 'transcribing', 'delivering']);

export const dictationChannels = {
  state: event('dictation:state', z.strictObject({ state: dictationState })),
} as const;
