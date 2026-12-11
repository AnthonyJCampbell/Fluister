// The shared contract suites run against core's in-memory fakes (SLICES S3 "Done when").
import { describe, it } from 'vitest';
import {
  fileStoreSuite,
  hasherSuite,
  historyStoreSuite,
  modelStoreSuite,
  recorderSuite,
  settingsStoreSuite,
} from '../suites/index';
import {
  FakeHasher,
  FakeHistoryStore,
  FakeModelStore,
  FakeRecorder,
  FakeSettingsStore,
  MemoryFileStore,
  newHistoryDisk,
  newModelDisk,
  newSettingsDisk,
  toneFrame,
} from './index';

const t = { describe, it };

fileStoreSuite(t, () => new MemoryFileStore());
fileStoreSuite(t, () => new MemoryFileStore({ capacity: 10_000_000 }));
hasherSuite(t, () => new FakeHasher());

recorderSuite(t, () => {
  const recorder = new FakeRecorder();
  return {
    recorder,
    loseMic: () => recorder.loseMic(),
    produce: async (ms) => {
      for (let done = 0; done < ms; done += 100) recorder.feed(toneFrame(100, 8000));
    },
  };
});

settingsStoreSuite(t, () => {
  const disk = newSettingsDisk();
  return {
    open: () => new FakeSettingsStore(disk),
    plantCorrupt: () => {
      disk.corrupt = true;
    },
    plantNewerVersion: () => {
      disk.newerVersion = true;
    },
    failWrites: (error) => {
      if (error === null) delete disk.failWrites;
      else disk.failWrites = error;
    },
    diskSnapshot: () => JSON.stringify({ saved: disk.saved, writes: disk.writes }),
  };
});

describe('history with encryption available', () => {
  historyStoreSuite(t, () => {
    const disk = newHistoryDisk(true);
    return {
      open: (limit) => new FakeHistoryStore(disk, limit),
      failWrites: (error) => {
        if (error === null) delete disk.failWrites;
        else disk.failWrites = error;
      },
    };
  });
});

describe('history with encryption unavailable', () => {
  historyStoreSuite(t, () => {
    const disk = newHistoryDisk(false);
    return {
      open: (limit) => new FakeHistoryStore(disk, limit),
      failWrites: (error) => {
        if (error === null) delete disk.failWrites;
        else disk.failWrites = error;
      },
    };
  });
});

modelStoreSuite(t, () => {
  const disk = newModelDisk();
  return {
    store: new FakeModelStore(undefined, undefined, disk),
    downloadable: 'small-q5_1',
    builtIn: 'base-q5_1',
    failNextDownload: (outcome) => {
      disk.outcome.set('small-q5_1', outcome);
    },
    partFiles: () => [], // the fake never writes .part files
  };
});
