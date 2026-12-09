// The contract suites are only worth something if they fail on a wrong implementation. Each case below breaks one
// rule in an otherwise correct fake and checks that the suite catches it.
import { createFakePlatform } from '@fluister/platform/fake/index';
import { FakeSpeechEngine, FakeVad } from '@fluister/engines/fake/index';
import { describe, expect, it } from 'vitest';
import {
  FakeHasher,
  FakeHistoryStore,
  FakeModelStore,
  FakeRecorder,
  FakeSettingsStore,
  MemoryFileStore,
  newHistoryDisk,
  newSettingsDisk,
  toneFrame,
} from '../fakes/index';
import type { Platform } from '../platform';
import {
  fileStoreSuite,
  hasherSuite,
  historyStoreSuite,
  modelStoreSuite,
  platformSuite,
  recorderSuite,
  settingsStoreSuite,
  speechEngineSuite,
  type SuiteApi,
  vadSuite,
} from './index';
import { checkEqual, checkError, deepEqual } from './harness';

/** Runs a suite outside the test runner and returns the names of the tests that failed. */
async function failures(register: (t: SuiteApi) => void): Promise<string[]> {
  const tests: { name: string; fn: () => void | Promise<void> }[] = [];
  register({ describe: (_n, fn) => fn(), it: (name, fn) => tests.push({ name, fn }) });
  const failed: string[] = [];
  for (const test of tests) {
    try {
      await test.fn();
    } catch {
      failed.push(test.name);
    }
  }
  return failed;
}

describe('contract suites catch broken implementations', () => {
  it('pass on the fakes as they are', async () => {
    expect(await failures((t) => hasherSuite(t, () => new FakeHasher()))).toEqual([]);
    expect(await failures((t) => fileStoreSuite(t, () => new MemoryFileStore()))).toEqual([]);
  });

  it('Hasher: a wrong digest', async () => {
    const broken = { sha256: () => ({ update: () => undefined, digest: () => '0'.repeat(64) }) };
    expect((await failures((t) => hasherSuite(t, () => broken))).length).toBeGreaterThan(0);
  });

  it('FileStore: append that overwrites', async () => {
    class Overwrites extends MemoryFileStore {
      override append(path: string, data: Uint8Array) {
        return this.writeAtomic(path, data);
      }
    }
    expect(await failures((t) => fileStoreSuite(t, () => new Overwrites()))).toContain(
      'append creates the file and then adds to its end',
    );
  });

  it('Platform: accepting every combo', async () => {
    const lax = (): Platform => {
      const p = createFakePlatform();
      return { ...p, hotkeys: { ...p.hotkeys, register: () => ({ ok: true, value: undefined }) } };
    };
    expect(await failures((t) => platformSuite(t, lax))).toEqual(
      expect.arrayContaining(['rejects combos §4.2 does not allow', 'reports in_use when two ids want the same combo']),
    );
  });

  it('Platform: pasting without an expected target', async () => {
    const unsafe = (): Platform => {
      const p = createFakePlatform();
      return { ...p, paste: { ...p.paste, deliver: async () => ({ ok: true, value: undefined }) } };
    };
    expect(await failures((t) => platformSuite(t, unsafe))).toEqual(
      expect.arrayContaining([
        'deliver refuses copyOnly and a missing target without throwing',
        'deliver refuses a target that is not in front',
      ]),
    );
  });

  it('SpeechEngine: ignoring the abort signal', async () => {
    class Deaf extends FakeSpeechEngine {
      override transcribe(...[audio, options]: Parameters<FakeSpeechEngine['transcribe']>) {
        return super.transcribe(audio, options, new AbortController().signal);
      }
    }
    const create = () => ({
      engine: new Deaf(),
      model: { id: 'm', engine: 'whisper' as const, files: [], builtIn: true },
      speech: { samples: toneFrame(500, 8000), sampleRate: 16000 as const },
    });
    expect(await failures((t) => speechEngineSuite(t, create))).toContain(
      'returns cancelled when the signal is already aborted',
    );
  });

  it('Vad: never hearing speech', async () => {
    const create = () => ({
      vad: new FakeVad({ threshold: 40_000 }),
      speech: toneFrame(1000, 8000),
      silence: new Int16Array(16000),
    });
    expect((await failures((t) => vadSuite(t, create))).length).toBeGreaterThan(0);
  });

  it('Recorder: frames after cancel', async () => {
    class Leaky extends FakeRecorder {
      override async cancel() {
        this.calls.push({ method: 'cancel' });
      }
    }
    const create = () => {
      const recorder = new Leaky();
      return {
        recorder,
        produce: async (ms: number) => {
          for (let d = 0; d < ms; d += 100) recorder.feed(toneFrame(100, 8000));
        },
      };
    };
    expect(await failures((t) => recorderSuite(t, create))).toContain(
      'cancel ends the recording and no frames arrive after it',
    );
  });

  it('SettingsStore: forgetting changes on restart', async () => {
    const create = () => ({ open: () => new FakeSettingsStore(newSettingsDisk()) });
    expect(await failures((t) => settingsStoreSuite(t, create))).toEqual(['keeps changes across a restart']);
  });

  it('HistoryStore: ignoring the limit', async () => {
    const create = () => {
      const disk = newHistoryDisk();
      return { open: () => new FakeHistoryStore(disk, 500) };
    };
    expect(await failures((t) => historyStoreSuite(t, create))).toEqual(['drops the oldest entries beyond the limit']);
  });

  it('ModelStore: deleting a built-in model', async () => {
    const create = () => ({
      store: new FakeModelStore(undefined, new Set()),
      downloadable: 'small-q5_1',
      builtIn: 'base-q5_1',
    });
    expect(await failures((t) => modelStoreSuite(t, create))).toContain(
      'lists built-in models as installed and refuses to delete them',
    );
  });
});

describe('harness', () => {
  it('deepEqual compares typed arrays by content and objects by keys', () => {
    expect(deepEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(deepEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(deepEqual([1], { 0: 1 })).toBe(false);
  });

  it('reports what was expected and what came back', () => {
    expect(() => checkEqual(1, 2, 'count')).toThrow('count: expected 2, got 1');
    expect(() => checkError({ ok: true }, 'in_use', 'register')).toThrow('expected error in_use, got ok');
    expect(() => checkError({ ok: false, error: 'invalid' }, ['in_use'], 'register')).toThrow('got invalid');
  });
});
