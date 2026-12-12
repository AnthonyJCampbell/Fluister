// S16: what the composition root decides on top of the machine: cues (§5.6), tray status (§5.1, §5.3), notifications
// in accessibility mode (§5.6), Copy last dictation (§4.7), model reload, power events (§4.1, §4.2), the VAD check
// result (§4.4.4) and quit (§4.11). On fakes; time moves only through advance().
import type { MessageCode } from '@fluister/core/contracts/errors';
import {
  FakeClock,
  FakeHistoryStore,
  FakeLogger,
  FakeRecorder,
  FakeSettingsStore,
  FakeCrypto,
  MemoryFileStore,
} from '@fluister/core/contracts/fakes/index';
import { FileHistoryStore } from '@fluister/core/history/store';
import { FileSettingsStore } from '@fluister/core/settings/store';
import { FakeSpeechEngine, FakeVad } from '@fluister/engines/fake/index';
import { createFakePlatform } from '@fluister/platform/fake/index';
import { describe, expect, it } from 'vitest';
import { createOverlayModel } from '../overlay/model';
import type { OverlayView } from '../shared/ipc/overlay';
import { createApp, type AppDeps, type AppStatus, type CueName } from './app';

async function settle(): Promise<void> {
  for (let i = 0; i < 2; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}

async function start(
  over: Partial<AppDeps> & { accessibility?: () => boolean } = {},
  arrange?: (s: FakeSettingsStore) => void,
) {
  const clock = new FakeClock(0);
  const platform = createFakePlatform();
  const recorder = new FakeRecorder(clock);
  const engine = new FakeSpeechEngine();
  const logger = Object.assign(new FakeLogger(), { flush: async () => undefined });
  const settings = new FakeSettingsStore();
  arrange?.(settings);
  const views: OverlayView[] = [];
  const model = createOverlayModel(clock, (v) => views.push(v));
  const cues: CueName[] = [];
  const notes: MessageCode[] = [];
  const statuses: AppStatus[] = [];
  const loads: string[] = [];
  const load = engine.load.bind(engine);
  engine.load = (m) => {
    loads.push(m.id);
    return load(m);
  };
  let ids = 0;
  const app = await createApp({
    platform,
    engine,
    vad: new FakeVad(),
    recorder,
    clock,
    logger,
    settings,
    history: new FakeHistoryStore(),
    overlay: { begin: () => model.begin(), show: model.show, idle: () => model.idle(), level: () => undefined },
    findModel: async (id) => (id === 'missing' ? null : { id, engine: 'parakeet', files: [], builtIn: true }),
    measuredRtf: () => null,
    newId: () => `d${++ids}`,
    playCue: (c) => cues.push(c),
    notify: (code) => notes.push(code),
    onStatus: (s) => statuses.push(s),
    ...over,
  });
  const advance = async (ms: number) => {
    for (let left = ms; left > 0; left -= 100) {
      clock.advance(Math.min(100, left));
      await settle();
    }
  };
  return {
    app,
    clock,
    platform,
    recorder,
    engine,
    logger,
    settings,
    views,
    cues,
    notes,
    statuses,
    loads,
    advance,
    async press() {
      platform.control.press('dictate');
      await settle();
    },
    async dictate(ms = 1000) {
      platform.control.setForeground({ handle: 'w1', elevated: false });
      platform.control.press('dictate');
      await settle();
      await advance(ms);
      platform.control.press('dictate');
      await settle();
      await advance(500);
    },
  };
}

describe('cues (§5.6)', () => {
  it('start, stop and done for a delivered dictation', async () => {
    const t = await start();
    await t.dictate();
    expect(t.cues).toEqual(['start', 'stop', 'done']);
    await t.app.quit();
  });

  it('error for an engine error', async () => {
    const t = await start();
    t.engine.setTranscript('crashed');
    await t.dictate();
    expect(t.cues).toEqual(['start', 'stop', 'error']);
    await t.app.quit();
  });

  it('none at all with sounds off', async () => {
    const t = await start({}, (s) => void s.update({ sounds: false }));
    await t.dictate();
    t.engine.setTranscript('crashed');
    await t.dictate();
    expect(t.cues).toEqual([]);
    await t.app.quit();
  });
});

describe('overlay', () => {
  it('begin() runs once for every recording', async () => {
    let begins = 0;
    const t = await start({ overlay: { begin: () => void begins++, show: () => undefined } });
    await t.dictate();
    expect(begins).toBe(1);
    await t.dictate();
    expect(begins).toBe(2);
    await t.app.quit();
  });
});

describe('tray status', () => {
  it('mic_lost while recording: the status stays writing until the text is delivered', async () => {
    const t = await start();
    t.platform.control.setForeground({ handle: 'w1', elevated: false });
    await t.press();
    await t.advance(1000);
    t.recorder.loseMic();
    expect(t.app.machine.state()).toBe('transcribing');
    expect(t.app.status()).toBe('writing');
    await t.advance(500);
    expect(t.platform.control.pasted).toHaveLength(1);
    expect(t.statuses).toEqual(['recording', 'writing', 'idle']);
    await t.app.quit();
  });

  it('idle → recording → writing → idle for a dictation', async () => {
    const t = await start();
    await t.dictate();
    expect(t.statuses).toEqual(['recording', 'writing', 'idle']);
    expect(t.app.status()).toBe('idle');
    await t.app.quit();
  });

  it('error after a failed dictation, idle again after the message time', async () => {
    const t = await start();
    t.engine.setTranscript('crashed');
    await t.dictate();
    expect(t.app.status()).toBe('error');
    await t.advance(6500);
    expect(t.app.status()).toBe('idle');
    await t.app.quit();
  });
});

describe('notifications in accessibility mode (§5.6)', () => {
  it('errors and copied are also notified when assistive technology is on', async () => {
    const t = await start({ accessibility: () => true });
    t.engine.setTranscript('crashed');
    await t.dictate();
    t.engine.setTranscript('Text.');
    t.platform.control.injectFails = true; // the paste fails, so the text is copied instead
    await t.dictate();
    expect(t.notes).toEqual(['transcribe_failed', 'copied']);
    await t.app.quit();
  });

  it('nothing is notified without assistive technology, and done is never notified', async () => {
    const t = await start({ accessibility: () => false });
    t.engine.setTranscript('crashed');
    await t.dictate();
    expect(t.notes).toEqual([]);
    const u = await start({ accessibility: () => true });
    await u.dictate();
    expect(u.notes).toEqual([]);
    await t.app.quit();
    await u.app.quit();
  });
});

describe('Copy last dictation (§4.7)', () => {
  it('does nothing before the first dictation', async () => {
    const t = await start();
    await t.app.copyLast();
    expect(t.platform.control.clipboardWrites).toEqual([]);
    await t.app.quit();
  });

  it('copies the last dictation and says so; a busy clipboard shows copy_failed', async () => {
    const t = await start();
    t.engine.setTranscript('Remember the milk.');
    await t.dictate();
    const before = t.platform.control.clipboardWrites.length;
    await t.app.copyLast();
    const writes = t.platform.control.clipboardWrites.slice(before);
    expect(writes.map((w) => w.reason)).toEqual(['copy']);
    expect(writes[0]!.text).toContain('Remember the milk.');
    expect(t.views.at(-1)).toEqual({ kind: 'message', code: 'copied' });
    t.platform.control.clipboardBusy = true;
    await t.app.copyLast();
    expect(t.views.at(-1)).toEqual({ kind: 'message', code: 'copy_failed' });
    await t.app.quit();
  });
});

describe('Copy last dictation during a dictation', () => {
  it('leaves the recording view up and the clipboard alone', async () => {
    const t = await start();
    await t.dictate();
    await t.press();
    await t.advance(500);
    const views = t.views.length;
    const writes = t.platform.control.clipboardWrites.length;
    await t.app.copyLast();
    expect(t.views).toHaveLength(views);
    expect(t.views.at(-1)?.kind).toBe('recording');
    expect(t.platform.control.clipboardWrites).toHaveLength(writes);
    await t.app.quit();
  });

  it('a dictation started while the copy is under way keeps its recording view', async () => {
    const t = await start();
    await t.dictate();
    const copying = t.app.copyLast();
    t.platform.control.press('dictate');
    await copying;
    await settle();
    await t.advance(500);
    expect(t.views.at(-1)?.kind).toBe('recording');
    expect(t.views.at(-1)).not.toHaveProperty('notice');
    await t.app.quit();
  });
});

describe('clipboard history setting on every paste call (§4.7, D25)', () => {
  it.each([true, false])('deliver, the copied fallback and copyLast all get %s', async (on) => {
    const t = await start({}, (s) => void s.update({ paste: { clipboardHistory: on } }));
    const { paste } = t.platform;
    const seen: [string, boolean | undefined][] = [];
    const deliver = paste.deliver.bind(paste);
    const copy = paste.copy.bind(paste);
    paste.deliver = (text, options) => {
      seen.push(['deliver', options.clipboardHistory]);
      return deliver(text, options);
    };
    paste.copy = (text, options) => {
      seen.push(['copy', options?.clipboardHistory]);
      return copy(text, options);
    };
    await t.dictate();
    t.platform.control.injectFails = true; // the paste fails, so the machine copies instead
    await t.dictate();
    await t.app.copyLast();
    expect(seen).toEqual([
      ['deliver', on],
      ['deliver', on],
      ['copy', on],
      ['copy', on],
    ]);
    await t.app.quit();
  });
});

describe('history limit at start-up (§4.8)', () => {
  it('150 entries at limit 500 survive a restart', async () => {
    const files = new MemoryFileStore();
    const crypto = new FakeCrypto();
    const clock = new FakeClock(0);
    const stores: FileHistoryStore[] = [];
    const run = async () => {
      const t = await start({
        settings: new FileSettingsStore(files, clock),
        history: (limit) => {
          const store = new FileHistoryStore(files, crypto, limit);
          stores.push(store);
          return store;
        },
      });
      return { t, history: stores.at(-1)! };
    };

    await new FileSettingsStore(files, clock).update({ history: { limit: 500 } });
    const first = await run();
    for (let i = 0; i < 150; i++) {
      await first.history.add({
        id: `h${i}`,
        time: i,
        text: `entry ${i}`,
        durationMs: 1000,
        language: 'en',
        model: 'm',
        outcome: 'pasted',
      });
    }
    await first.t.app.quit();

    const second = await run();
    expect(second.history.list()).toHaveLength(150);
    await second.t.app.quit();
  });
});

describe('language and model', () => {
  it('setLanguage stores the language the next dictation uses', async () => {
    const t = await start();
    await t.app.setLanguage('nl');
    expect(t.settings.get().speech.language).toBe('nl');
    await t.app.quit();
  });

  it('a model change reloads the engine; an uninstalled model gives model_missing at the next press', async () => {
    const t = await start();
    expect(t.loads).toEqual(['parakeet-tdt-0.6b-v3-int8']);
    await t.app.setModel('other-model');
    await settle();
    expect(t.loads).toEqual(['parakeet-tdt-0.6b-v3-int8', 'other-model']);
    expect(t.app.modelId()).toBe('other-model');
    await t.app.setModel('missing');
    await settle();
    await t.press();
    expect(t.app.machine.state()).toBe('idle');
    expect(t.views.at(-1)).toEqual({ kind: 'message', code: 'model_missing' });
    await t.app.quit();
  });
});

describe('power events (§4.1, §4.2)', () => {
  it('suspend while recording cancels it', async () => {
    const t = await start();
    await t.press();
    await t.advance(500);
    t.app.power('suspend');
    await settle();
    expect(t.app.machine.state()).toBe('idle');
    expect(t.logger.events('power').map((e) => e.fields['event'])).toEqual(['suspend']);
    await t.app.quit();
  });

  it('resume registers the dictate shortcut again', async () => {
    const t = await start();
    t.platform.hotkeys.unregisterAll(); // what sleep may do to a registration
    expect(t.platform.control.registered().has('dictate')).toBe(false);
    t.app.power('resume');
    expect(t.platform.control.registered().has('dictate')).toBe(true);
    await t.app.quit();
  });
});

describe('a shortcut lost on resume (§4.2)', () => {
  it('logs hotkey_failed per failed shortcut and shows hotkey_in_use for dictate', async () => {
    const opened: string[] = [];
    const t = await start({ openSettings: (page) => opened.push(page) });
    Object.assign(t.platform.hotkeys, {
      reregisterAll: () =>
        new Map([
          ['dictate', { ok: false, error: 'in_use' }],
          ['cancel', { ok: false, error: 'invalid' }],
        ]),
    });
    t.app.power('resume');
    expect(t.logger.events('hotkey_failed').map((e) => e.fields)).toEqual([
      { id: 'dictate', combo: 'ctrl+shift+Space', error: 'in_use' },
      { id: 'cancel', combo: 'Escape', error: 'invalid' },
    ]);
    expect(t.views.filter((v) => v.kind === 'message')).toEqual([
      { kind: 'message', code: 'hotkey_in_use', params: { shortcut: 'ctrl+shift+Space' } },
    ]);
    expect(opened).toEqual(['general']);
    await t.app.quit();
  });

  it('says nothing when every shortcut registers again', async () => {
    const t = await start();
    Object.assign(t.platform.hotkeys, { reregisterAll: () => new Map([['dictate', { ok: true, value: undefined }]]) });
    t.app.power('resume');
    expect(t.logger.events('hotkey_failed')).toEqual([]);
    expect(t.views).toEqual([]);
    await t.app.quit();
  });
});

describe('VAD model check at start-up (§4.4.4)', () => {
  it('a VAD model that failed its check fails the self-test: engine_failed, model_invalid logged', async () => {
    const t = await start({ vadProblem: 'model_invalid' });
    expect(t.logger.events('engine_selftest').map((e) => e.fields['ok'])).toEqual([false]);
    expect(t.logger.errors()).toContain('model_invalid');
    expect(t.views.at(-1)).toEqual({ kind: 'message', code: 'engine_failed' });
    await t.app.quit();
  });
});

describe('quit (§4.11)', () => {
  it('aborts a running dictation, unregisters shortcuts and disposes the engine, once', async () => {
    const t = await start();
    await t.press();
    await t.advance(500);
    await Promise.all([t.app.quit(), t.app.quit()]);
    expect(t.app.machine.state()).toBe('idle');
    expect(t.platform.control.registered().size).toBe(0);
    expect(t.engine.disposed).toBe(true);
    expect(t.platform.control.pasted).toEqual([]);
  });
});
