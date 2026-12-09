// Contract suites: SettingsStore (§4.10), HistoryStore (§4.8), ModelStore (§4.9). Each harness opens stores over one
// shared "disk", so a suite can check what survives a restart by opening a second store.
import { defaultSettings } from '../../settings/defaults';
import type { HistoryEntry, HistoryLimit } from '../history';
import type { SettingsPatch } from '../settings';
import type { HistoryStore, ModelStore, SettingsStore } from '../stores';
import { check, checkEqual, checkError, checkOk, type SuiteApi } from './harness';

// ---- settings ----

export interface SettingsStoreHarness {
  /** A store over this harness's disk; every call returns a new instance (a restart). */
  open(): Promise<SettingsStore> | SettingsStore;
  /** Optional hooks; a suite case that needs a missing hook is skipped. */
  /** Puts an unreadable settings file on the disk. */
  plantCorrupt?(): Promise<void> | void;
  /** Puts a settings file from a newer version on the disk. */
  plantNewerVersion?(): Promise<void> | void;
  /** Makes every write to the settings file fail with this error (null: stop failing). */
  failWrites?(error: 'disk_full' | 'io' | null): Promise<void> | void;
  /** A comparable picture of the settings file as it is on disk right now. */
  diskSnapshot?(): Promise<string> | string;
  cleanup?(): Promise<void> | void;
}

export function settingsStoreSuite(
  t: SuiteApi,
  create: () => Promise<SettingsStoreHarness> | SettingsStoreHarness,
): void {
  const withHarness = (fn: (h: SettingsStoreHarness) => Promise<void>) => async () => {
    const h = await create();
    try {
      await fn(h);
    } finally {
      await h.cleanup?.();
    }
  };
  const loaded = async (h: SettingsStoreHarness) => {
    const s = await h.open();
    await s.load();
    return s;
  };

  t.describe('SettingsStore contract', () => {
    t.it(
      'starts from the defaults when there is no file',
      withHarness(async (h) => {
        const s = await h.open();
        const info = await s.load();
        checkEqual(s.get(), defaultSettings, 'settings without a file');
        checkEqual(info.corrupt, false, 'corrupt');
        checkEqual(info.newerVersion, false, 'newerVersion');
      }),
    );

    t.it(
      'applies a change, keeps the rest of the group, and tells listeners once',
      withHarness(async (h) => {
        const s = await loaded(h);
        const seen: unknown[] = [];
        const off = s.onChange((x) => seen.push(x.speech.language));
        const next = checkOk(await s.update({ speech: { language: 'nl' } }), 'update(language nl)');
        checkEqual(next.speech.language, 'nl', 'returned settings');
        checkEqual(next.speech.quality, defaultSettings.speech.quality, 'other keys of the group kept');
        checkEqual(s.get().speech.language, 'nl', 'get() after update');
        checkEqual(seen, ['nl'], 'onChange calls');
        off();
        checkOk(await s.update({ sounds: false }), 'update(sounds)');
        checkEqual(seen, ['nl'], 'onChange after unsubscribe');
      }),
    );

    t.it(
      'rejects invalid changes and changes nothing',
      withHarness(async (h) => {
        const s = await loaded(h);
        const bad: unknown[] = [
          { shortcut: { tapThresholdMs: 5 } },
          { paste: { restoreDelayMs: 5000 } },
          { history: { limit: 7 } },
          { speech: { language: 'fr' } },
          { shortcut: { combo: { mods: [], key: 'KeyA' } } },
          { notASetting: true },
        ];
        for (const patch of bad) {
          checkError(await s.update(patch as SettingsPatch), 'invalid', `update(${JSON.stringify(patch)})`);
        }
        checkEqual(s.get(), defaultSettings, 'settings after invalid updates');
      }),
    );

    t.it(
      'get() returns a copy',
      withHarness(async (h) => {
        const s = await loaded(h);
        const copy = s.get();
        copy.speech.language = 'nl';
        checkEqual(s.get().speech.language, defaultSettings.speech.language, 'store changed through a returned object');
      }),
    );

    t.it(
      'a corrupt file loads as corrupt with the defaults',
      withHarness(async (h) => {
        if (h.plantCorrupt === undefined) return;
        await h.plantCorrupt();
        const s = await h.open();
        const info = await s.load();
        checkEqual(info.corrupt, true, 'corrupt');
        checkEqual(info.newerVersion, false, 'newerVersion');
        checkEqual(s.get(), defaultSettings, 'settings after a corrupt load');
      }),
    );

    t.it(
      'a newer-version file loads with the defaults and an update never changes the file',
      withHarness(async (h) => {
        if (h.plantNewerVersion === undefined) return;
        await h.plantNewerVersion();
        const before = await h.diskSnapshot?.();
        const s = await h.open();
        const info = await s.load();
        checkEqual(info.newerVersion, true, 'newerVersion');
        checkEqual(info.corrupt, false, 'corrupt');
        checkEqual(s.get(), defaultSettings, 'settings after a newer-version load');
        const next = checkOk(await s.update({ sounds: false }), 'update after a newer-version load');
        checkEqual(next.sounds, false, 'in-memory change');
        checkEqual(s.get().sounds, false, 'get() after update');
        if (h.diskSnapshot !== undefined) checkEqual(await h.diskSnapshot(), before, 'file after update');
      }),
    );

    t.it(
      'a failed write returns the error and leaves get() unchanged',
      withHarness(async (h) => {
        if (h.failWrites === undefined) return;
        const s = await loaded(h);
        const before = s.get();
        let heard = 0;
        s.onChange(() => heard++);
        for (const error of ['disk_full', 'io'] as const) {
          await h.failWrites(error);
          checkError(await s.update({ sounds: false }), error, `update() with writes failing (${error})`);
          checkEqual(s.get(), before, `get() after a failed write (${error})`);
        }
        checkEqual(heard, 0, 'onChange calls after failed writes');
        await h.failWrites(null);
        checkOk(await s.update({ sounds: false }), 'update() once writes work again');
      }),
    );

    t.it(
      'keeps changes across a restart',
      withHarness(async (h) => {
        const s = await loaded(h);
        checkOk(
          await s.update({
            shortcut: { mode: 'hold', tapThresholdMs: 450 },
            history: { limit: 500 },
            firstRunDone: true,
          }),
          'update',
        );
        const again = await loaded(h);
        checkEqual(again.get(), s.get(), 'settings after restart');
      }),
    );
  });
}

// ---- history ----

export interface HistoryStoreHarness {
  /** A store over this harness's disk, with the given limit; a new instance each call. */
  open(limit: HistoryLimit): Promise<HistoryStore> | HistoryStore;
  /** Optional: makes every write to the history file fail with this error (null: stop failing). */
  failWrites?(error: 'disk_full' | 'io' | null): Promise<void> | void;
  cleanup?(): Promise<void> | void;
}

export const historyEntry = (n: number, text = `entry ${n}`): HistoryEntry => ({
  id: `id-${n}`,
  time: 1_700_000_000_000 + n * 1000,
  text,
  durationMs: 1000 + n,
  language: 'en',
  model: 'base-q5_1',
  outcome: n % 2 === 0 ? 'pasted' : 'copied',
});

export function historyStoreSuite(t: SuiteApi, create: () => Promise<HistoryStoreHarness> | HistoryStoreHarness): void {
  const withHarness = (fn: (h: HistoryStoreHarness) => Promise<void>) => async () => {
    const h = await create();
    try {
      await fn(h);
    } finally {
      await h.cleanup?.();
    }
  };
  const loaded = async (h: HistoryStoreHarness, limit: HistoryLimit = 100) => {
    const s = await h.open(limit);
    await s.load();
    return s;
  };
  const ids = (s: HistoryStore) => s.list().map((e) => e.id);

  t.describe('HistoryStore contract', () => {
    t.it(
      'starts empty',
      withHarness(async (h) => {
        const s = await loaded(h);
        checkEqual(s.list(), [], 'list()');
        checkEqual(typeof s.available(), 'boolean', 'available()');
      }),
    );

    t.it(
      'lists newest first',
      withHarness(async (h) => {
        const s = await loaded(h);
        for (const n of [1, 2, 3]) checkOk(await s.add(historyEntry(n)), `add(${n})`);
        checkEqual(ids(s), ['id-3', 'id-2', 'id-1'], 'order');
        checkEqual(s.list()[0], historyEntry(3), 'entry content');
      }),
    );

    t.it(
      'drops the oldest entries beyond the limit',
      withHarness(async (h) => {
        const s = await loaded(h, 100);
        for (let n = 1; n <= 101; n++) checkOk(await s.add(historyEntry(n)), `add(${n})`);
        checkEqual(s.list().length, 100, 'entries kept');
        checkEqual(ids(s).includes('id-1'), false, 'oldest entry dropped');
        checkOk(await s.setLimit(500), 'setLimit(500)');
        checkEqual(s.list().length, 100, 'raising the limit keeps the entries');
      }),
    );

    t.it(
      'removes one entry, and clears all',
      withHarness(async (h) => {
        const s = await loaded(h);
        for (const n of [1, 2, 3]) await s.add(historyEntry(n));
        checkOk(await s.remove('id-2'), 'remove(id-2)');
        checkEqual(ids(s), ['id-3', 'id-1'], 'after remove');
        checkOk(await s.clear(), 'clear()');
        checkEqual(s.list(), [], 'after clear');
      }),
    );

    t.it(
      'limit 0 keeps nothing, now or after a restart',
      withHarness(async (h) => {
        const s = await loaded(h);
        await s.add(historyEntry(1));
        checkOk(await s.setLimit(0), 'setLimit(0)');
        checkEqual(s.list(), [], 'after setLimit(0)');
        checkOk(await s.add(historyEntry(2)), 'add with limit 0');
        checkEqual(s.list(), [], 'add with limit 0 keeps nothing');
        const again = await loaded(h, 0);
        checkEqual(again.list(), [], 'after restart');
      }),
    );

    t.it(
      'keeps entries across a restart when available, and none when not',
      withHarness(async (h) => {
        const s = await loaded(h);
        await s.add(historyEntry(1, 'naïve café – ünï'));
        await s.add(historyEntry(2));
        const again = await loaded(h);
        checkEqual(again.list(), s.available() ? s.list() : [], 'entries after restart');
      }),
    );

    t.it(
      'a failed write returns the error and leaves list() unchanged',
      withHarness(async (h) => {
        if (h.failWrites === undefined) return;
        const s = await loaded(h);
        if (!s.available()) return; // nothing is written without encryption
        for (const n of [1, 2]) checkOk(await s.add(historyEntry(n)), `add(${n})`);
        const before = s.list();
        await h.failWrites('disk_full');
        checkError(await s.add(historyEntry(3)), 'disk_full', 'add() with writes failing');
        checkEqual(s.list(), before, 'list() after a failed add');
        await h.failWrites('io');
        checkError(await s.remove('id-1'), 'io', 'remove() with writes failing');
        checkEqual(s.list(), before, 'list() after a failed remove');
        checkError(await s.clear(), 'io', 'clear() with writes failing');
        checkEqual(s.list(), before, 'list() after a failed clear');
        await h.failWrites(null);
        checkOk(await s.add(historyEntry(3)), 'add() once writes work again');
        checkEqual(ids(s), ['id-3', 'id-2', 'id-1'], 'list() after recovery');
      }),
    );

    t.it(
      'list() returns a copy',
      withHarness(async (h) => {
        const s = await loaded(h);
        await s.add(historyEntry(1));
        s.list()[0]!.text = 'changed';
        checkEqual(s.list()[0]!.text, 'entry 1', 'store changed through a returned object');
      }),
    );
  });
}

// ---- models ----

export interface ModelStoreHarness {
  store: ModelStore;
  /** A catalogue id the harness can download. */
  downloadable: string;
  /** A built-in catalogue id. */
  builtIn: string;
  /** Optional: makes the next download of `downloadable` end this way (the real store: a wrong hash, a full disk). */
  failNextDownload?(outcome: 'hash_mismatch' | 'disk_full'): Promise<void> | void;
  /** Optional: the `.part` files left on disk right now. */
  partFiles?(): Promise<string[]> | string[];
  cleanup?(): Promise<void> | void;
}

const HEX64 = /^[0-9a-f]{64}$/;

export function modelStoreSuite(t: SuiteApi, create: () => Promise<ModelStoreHarness> | ModelStoreHarness): void {
  const withHarness = (fn: (h: ModelStoreHarness) => Promise<void>) => async () => {
    const h = await create();
    try {
      await fn(h);
    } finally {
      await h.cleanup?.();
    }
  };
  const signal = () => new AbortController().signal;

  t.describe('ModelStore contract', () => {
    t.it(
      'has a catalogue with unique ids, https URLs and SHA-256 hashes',
      withHarness(async (h) => {
        const cat = h.store.catalog();
        check(cat.length > 0, 'empty catalogue');
        checkEqual(new Set(cat.map((e) => e.id)).size, cat.length, 'unique ids');
        for (const e of cat) {
          check(e.files.length > 0, `${e.id} has no files`);
          for (const f of e.files) {
            check(HEX64.test(f.sha256), `${e.id}/${f.name} sha256`);
            check(f.url.startsWith('https://'), `${e.id}/${f.name} url`);
            check(f.size > 0, `${e.id}/${f.name} size`);
          }
        }
      }),
    );

    t.it(
      'lists built-in models as installed and refuses to delete them',
      withHarness(async (h) => {
        checkEqual(await h.store.isInstalled(h.builtIn), true, 'isInstalled(builtIn)');
        const m = (await h.store.installed()).find((x) => x.id === h.builtIn);
        if (m !== undefined) checkEqual(m.builtIn, true, 'builtIn flag');
        checkError(await h.store.remove(h.builtIn), 'built_in', 'remove(builtIn)');
        checkEqual(await h.store.isInstalled(h.builtIn), true, 'still installed');
      }),
    );

    t.it(
      'refuses unknown ids',
      withHarness(async (h) => {
        checkError(
          await h.store.download('no-such-model', { signal: signal(), onProgress: () => undefined }),
          'unknown_model',
          'download(unknown)',
        );
        checkError(await h.store.remove('no-such-model'), ['not_installed'], 'remove(unknown)');
      }),
    );

    t.it(
      'a cancelled download leaves nothing installed',
      withHarness(async (h) => {
        const ac = new AbortController();
        ac.abort();
        checkError(
          await h.store.download(h.downloadable, { signal: ac.signal, onProgress: () => undefined }),
          'cancelled',
          'download(aborted)',
        );
        checkEqual(await h.store.isInstalled(h.downloadable), false, 'installed after cancel');
      }),
    );

    for (const outcome of ['hash_mismatch', 'disk_full'] as const) {
      t.it(
        `a download that ends in ${outcome} leaves nothing installed and no .part file`,
        withHarness(async (h) => {
          if (h.failNextDownload === undefined) return;
          await h.failNextDownload(outcome);
          checkError(
            await h.store.download(h.downloadable, { signal: signal(), onProgress: () => undefined }),
            outcome,
            `download() ending in ${outcome}`,
          );
          checkEqual(await h.store.isInstalled(h.downloadable), false, 'installed after the failure');
          checkEqual(
            (await h.store.installed()).some((m) => m.id === h.downloadable),
            false,
            'listed as installed after the failure',
          );
          if (h.partFiles !== undefined) checkEqual(await h.partFiles(), [], '.part files after the failure');
        }),
      );
    }

    t.it(
      'downloads with rising progress that ends at 1, then deletes',
      withHarness(async (h) => {
        checkEqual(await h.store.isInstalled(h.downloadable), false, 'installed before download');
        const progress: number[] = [];
        checkOk(
          await h.store.download(h.downloadable, { signal: signal(), onProgress: (f) => progress.push(f) }),
          'download()',
        );
        check(progress.length > 0, 'no progress reported');
        for (let i = 1; i < progress.length; i++) check(progress[i]! >= progress[i - 1]!, 'progress went backwards');
        checkEqual(progress[progress.length - 1], 1, 'last progress');
        checkEqual(await h.store.isInstalled(h.downloadable), true, 'installed after download');
        const m = (await h.store.installed()).find((x) => x.id === h.downloadable);
        if (m !== undefined) checkEqual(m.builtIn, false, 'downloaded model is not built-in');
        checkOk(await h.store.remove(h.downloadable), 'remove()');
        checkEqual(await h.store.isInstalled(h.downloadable), false, 'installed after remove');
        checkError(await h.store.remove(h.downloadable), 'not_installed', 'second remove()');
      }),
    );
  });
}
