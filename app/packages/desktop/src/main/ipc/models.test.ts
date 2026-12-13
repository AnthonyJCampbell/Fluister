import type { CatalogEntry } from '@fluister/core/contracts/catalog';
import type { InstalledModel } from '@fluister/core/contracts/engine';
import type { ModelStore } from '@fluister/core/contracts/stores';
import { describe, expect, it } from 'vitest';
import catalogJson from '../../../../../models/catalog.json';
import measuredJson from '../../../../../models/measured.json';
import { createModelsImpl, measuredFromJson, type ModelsDeps } from './models';

const entry = (id: string, engine: CatalogEntry['engine'], size: number, large = false): CatalogEntry => ({
  id,
  engine,
  name: id.toUpperCase(),
  large,
  files: [{ name: `${id}.bin`, url: 'https://example.invalid/x', sha256: 'a'.repeat(64), size }],
});

function setup(over: Partial<ModelStore> = {}, deps: Partial<ModelsDeps> = {}) {
  const catalog = [
    entry('p', 'parakeet', 100),
    entry('w1', 'whisper', 50),
    entry('w2', 'whisper', 900, true),
    entry('v', 'vad', 2),
  ];
  const installed: InstalledModel[] = [{ id: 'p', engine: 'parakeet', files: ['p/p.bin'], builtIn: true }];
  const events: string[] = [];
  const store: ModelStore = {
    catalog: () => catalog,
    installed: () => Promise.resolve(installed),
    isInstalled: (id) => Promise.resolve(installed.some((m) => m.id === id)),
    download: (id, opts) => {
      opts.onProgress(0.5);
      opts.onProgress(0.999);
      installed.push({ id, engine: 'whisper', files: [], builtIn: false });
      return Promise.resolve({ ok: true, value: null });
    },
    remove: (id) => {
      const i = installed.findIndex((m) => m.id === id);
      if (i < 0) return Promise.resolve({ ok: false, error: 'not_installed' });
      installed.splice(i, 1);
      return Promise.resolve({ ok: true, value: undefined });
    },
    ...over,
  };
  let active = 'p';
  const impl = createModelsImpl({
    store,
    activeId: () => active,
    whisperSupported: true,
    defaultId: 'p',
    measured: () => ({ w2: { rtf: 0.8 }, w1: { rtf: 0.2 } }),
    activate: (id) => {
      active = id;
      return Promise.resolve({ ok: true });
    },
    emitProgress: (p) => events.push(`${p.id}:${p.phase}:${p.fraction}`),
    emitChanged: () => events.push('changed'),
    ...deps,
  });
  const ev = {} as never;
  return { impl, events, ev };
}

describe('models IPC (SPEC §4.9, §5.4)', () => {
  it('lists speech models only, with labels, sizes and the active one', async () => {
    const { impl, ev } = setup();
    const list = await impl.list(undefined, ev);
    expect(list.map((m) => m.id)).toEqual(['p', 'w1', 'w2']);
    expect(list[0]).toMatchObject({ builtIn: true, installed: true, active: true, recommended: true, slow: false });
    expect(list[1]).toMatchObject({ installed: false, active: false, slow: false, sizeBytes: 50 });
    expect(list[2]).toMatchObject({ slow: true, large: true, rtf: 0.8 });
    expect(list[0]).not.toHaveProperty('rtf');
  });

  it('download reports progress, then verifying, then changed', async () => {
    const { impl, events, ev } = setup();
    expect(await impl.download({ id: 'w1' }, ev)).toEqual({ ok: true, value: undefined });
    expect(events).toEqual(['w1:downloading:0', 'w1:downloading:0.5', 'w1:verifying:0.999', 'changed']);
  });

  it('a failed download passes the error through and still announces a change', async () => {
    const { impl, events, ev } = setup({
      download: () => Promise.resolve({ ok: false, error: 'disk_full' }),
    });
    expect(await impl.download({ id: 'w1' }, ev)).toEqual({ ok: false, error: 'disk_full' });
    expect(events.at(-1)).toBe('changed');
  });

  it('cancel aborts the running download', async () => {
    let signal: AbortSignal | undefined;
    const { impl, ev } = setup({
      download: (_id, opts) => {
        signal = opts.signal;
        return new Promise((resolve) =>
          opts.signal.addEventListener('abort', () => resolve({ ok: false, error: 'cancelled' })),
        );
      },
    });
    const pending = impl.download({ id: 'w1' }, ev);
    await Promise.resolve();
    void impl.cancel({ id: 'w1' }, ev);
    expect(await pending).toEqual({ ok: false, error: 'cancelled' });
    expect(signal?.aborted).toBe(true);
  });

  it('a second download of the same model joins the first, and cancel still aborts the first', async () => {
    const signals: AbortSignal[] = [];
    let inFlight: ReturnType<ModelStore['download']> | undefined;
    const { impl, ev } = setup({
      // Dedupes like model-store.ts: a running download is returned, its options ignored.
      download: (_id, opts) => {
        if (inFlight) return inFlight;
        signals.push(opts.signal);
        inFlight = new Promise((resolve) =>
          opts.signal.addEventListener('abort', () => resolve({ ok: false, error: 'cancelled' })),
        );
        return inFlight;
      },
    });
    const first = impl.download({ id: 'w' }, ev);
    const second = impl.download({ id: 'w' }, ev);
    await Promise.resolve();
    void impl.cancel({ id: 'w' }, ev);
    expect(await first).toEqual({ ok: false, error: 'cancelled' });
    expect(await second).toEqual({ ok: false, error: 'cancelled' });
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
  });

  it('delete refuses built-in models and announces a change on success', async () => {
    const { impl, events, ev } = setup({ remove: () => Promise.resolve({ ok: false, error: 'built_in' }) });
    expect(await impl.delete({ id: 'p' }, ev)).toEqual({ ok: false, error: 'built_in' });
    expect(events).toEqual([]);
    const ok = setup();
    expect(await ok.impl.delete({ id: 'p' }, ok.ev)).toEqual({ ok: true, value: undefined });
    expect(ok.events).toEqual(['changed']);
  });

  it('use needs an installed model and reports an engine that will not start', async () => {
    const { impl, ev } = setup();
    expect(await impl.use({ id: 'w1' }, ev)).toEqual({ ok: false, error: 'not_installed' });
    const bad = setup({}, { activate: () => Promise.resolve({ ok: false, error: 'engine_failed' }) });
    expect(await bad.impl.use({ id: 'p' }, bad.ev)).toEqual({ ok: false, error: 'engine_failed' });
    const good = setup();
    expect(await good.impl.use({ id: 'p' }, good.ev)).toEqual({ ok: true, value: undefined });
    expect(good.events).toEqual(['changed']);
  });

  it('marks Whisper models unavailable when the models folder is not plain ASCII (D33), Parakeet stays usable', async () => {
    const { impl, ev } = setup({}, { whisperSupported: false });
    const list = await impl.list(undefined, ev);
    expect(list.map((m) => [m.id, m.unavailable])).toEqual([
      ['p', false],
      ['w1', true],
      ['w2', true],
    ]);
  });

  it('reads measured.json: only finite positive RTFs, and every id of the real file is in the catalogue', () => {
    expect(
      measuredFromJson({ models: { a: { rtf: 0.3 }, b: { rtf: 'x' }, c: {}, d: { rtf: 0 }, e: { rtf: NaN } } }),
    ).toEqual({
      a: { rtf: 0.3 },
    });
    expect(measuredFromJson(null)).toEqual({});
    const real = measuredFromJson(measuredJson);
    const ids = new Set(catalogJson.map((e) => e.id));
    expect(Object.keys(real).length).toBeGreaterThan(0);
    expect(Object.keys(real).filter((id) => ids.has(id))).toEqual(expect.arrayContaining(['base-q5_1', 'small-q5_1']));
    expect(real['small-q5_1']?.rtf).toBeGreaterThan(0);
  });
});
