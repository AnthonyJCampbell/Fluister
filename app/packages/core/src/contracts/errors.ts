// SPEC §3.3 and §5.7: message and error codes. Frozen after S3.
import type { MessageCodeKey } from '../strings/messages';
import type { EngineError } from './engine';
import type { PasteError } from './types';

/** The codes in §5.7; the keys of strings/messages.ts. */
export type MessageCode = MessageCodeKey;
export type ErrorCode = MessageCode | EngineError | PasteError | 'clipboard_busy' | 'startup_failed' | 'internal';
