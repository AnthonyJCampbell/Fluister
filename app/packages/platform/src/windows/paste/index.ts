// Windows text delivery (SPEC §4.7). S16 assembles platform/src/windows/index.ts from this and S12's parts:
// `createSystemPaste({ checks, logger })` in the main process.
export { createSystemPaste } from './system';
export { createWindowsPaste, type RestoreOutcome, type WindowsPaste } from './deliver';
export type { ClipboardEntry, ClipboardPort, KeyChord, KeySender, PasteChecks, WindowsPasteDeps } from './ports';
