// SPEC §3.3: the contracts every package codes against. Frozen after S3 (AGENTS.md §5).
export type * from './types';
export type * from './platform';
export type * from './engine';
export type * from './settings';
export type * from './history';
export type * from './catalog';
export type * from './stores';
export type * from './errors';
export type {
  Recorder,
  VadStream,
  VadEvent,
  Vad,
  Transcriber,
  Clock,
  FileStore,
  Hasher,
  Crypto,
  Http,
  Logger,
  LogValue,
} from './ports';
export { FileError } from './ports';
export { LOG_EVENT_FIELDS, LOG_EVENTS, type LogEvent } from './log-events';
