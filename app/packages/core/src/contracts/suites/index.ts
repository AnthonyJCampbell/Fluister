// Shared contract suites (SPEC §8.2): one per port, each a function that takes the runner's describe/it and a factory.
export * from './harness';
export { platformSuite } from './platform';
export { speechEngineSuite, type SpeechEngineHarness } from './speech-engine';
export { vadSuite, type VadHarness } from './vad';
export { recorderSuite, type RecorderHarness } from './recorder';
export { fileStoreSuite } from './file-store';
export { hasherSuite } from './hasher';
export {
  settingsStoreSuite,
  type SettingsStoreHarness,
  historyStoreSuite,
  type HistoryStoreHarness,
  historyEntry,
  modelStoreSuite,
  type ModelStoreHarness,
} from './stores';
