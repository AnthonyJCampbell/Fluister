// In-memory fakes for the ports that core and desktop implement. Platform and engine fakes live in
// @fluister/platform/fake and @fluister/engines/fake.
export { FakeClock } from './clock';
export { MemoryFileStore, type MemoryFileStoreOptions } from './file-store';
export { FakeHasher, sha256Hex } from './hasher';
export { FakeCrypto } from './crypto';
export { FakeHttp, type FakeRoute } from './http';
export { FakeLogger, type LoggedRecord } from './logger';
export { FakeRecorder, toneFrame, SAMPLES_PER_MS } from './recorder';
export { FakeTranscriber } from './transcriber';
export {
  FakeSettingsStore,
  newSettingsDisk,
  type SettingsDisk,
  FakeHistoryStore,
  newHistoryDisk,
  type HistoryDisk,
  FakeModelStore,
  newModelDisk,
  type ModelDisk,
  fakeCatalog,
  fakeModelBytes,
} from './stores';
