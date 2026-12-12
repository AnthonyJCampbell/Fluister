// The SettingsStore contract suite (S3) against the real store over an in-memory FileStore.
import { describe, it } from 'vitest';
import { FakeClock, MemoryFileStore } from '../contracts/fakes/index';
import { bytes, settingsStoreSuite, text } from '../contracts/suites/index';
import { FailingFiles } from './failing-files.test';
import { FileSettingsStore, SETTINGS_FILE } from './store';

settingsStoreSuite({ describe, it }, () => {
  const files = new FailingFiles(new MemoryFileStore());
  return {
    open: () => new FileSettingsStore(files, new FakeClock(1000)),
    plantCorrupt: () => files.inner.writeAtomic(SETTINGS_FILE, bytes('{ not json')),
    plantNewerVersion: () => files.inner.writeAtomic(SETTINGS_FILE, bytes('{"version":99,"futureKey":true}')),
    failWrites: (e) => {
      files.failWith = e;
    },
    diskSnapshot: async () => text(await files.read(SETTINGS_FILE)) ?? '<none>',
  };
});
