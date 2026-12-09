// The HistoryStore contract suite (S3) against the real store over in-memory files, with and without encryption.
import { describe, it } from 'vitest';
import { FakeCrypto, MemoryFileStore } from '../contracts/fakes/index';
import { historyStoreSuite } from '../contracts/suites/index';
import { FailingFiles } from '../settings/failing-files.test';
import { FileHistoryStore } from './store';

for (const encryption of [true, false]) {
  describe(`history, encryption ${encryption ? 'available' : 'unavailable'}`, () => {
    historyStoreSuite({ describe, it }, () => {
      const files = new FailingFiles(new MemoryFileStore());
      const crypto = new FakeCrypto(encryption);
      return {
        open: (limit) => new FileHistoryStore(files, crypto, limit),
        failWrites: (e) => {
          files.failWith = e;
        },
      };
    });
  });
}
