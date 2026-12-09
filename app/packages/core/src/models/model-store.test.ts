import { describe, expect, it } from 'vitest';
import type { CatalogEntry } from '../contracts/catalog';
import { FakeClock, FakeHasher, FakeHttp, FakeLogger, MemoryFileStore, sha256Hex } from '../contracts/fakes';
import { createModelStore } from './model-store';

const body = new TextEncoder().encode('model-bytes');
const mk = (id: string, engine: CatalogEntry['engine']): CatalogEntry => ({
  id,
  engine,
  name: id,
  large: false,
  files: [{ name: `${id}.bin`, url: `https://x.example/${id}`, sha256: sha256Hex(body), size: body.length }],
});
const catalog = [mk('base', 'whisper'), mk('tiny', 'whisper'), mk('vad', 'vad')];

function setup() {
  const files = new MemoryFileStore();
  const builtIn = new MemoryFileStore();
  const http = new FakeHttp();
  for (const e of catalog) http.route(`https://x.example/${e.id}`, { body });
  const logger = new FakeLogger();
  const store = createModelStore({
    catalog,
    files,
    builtIn,
    http,
    hasher: new FakeHasher(),
    clock: new FakeClock(),
    logger,
  });
  return { files, builtIn, http, logger, store };
}
const opts = () => ({ signal: new AbortController().signal, onProgress: () => undefined });

describe('model store', () => {
  it('lists the catalogue and nothing installed at first', async () => {
    const { store } = setup();
    expect(store.catalog().map((e) => e.id)).toEqual(['base', 'tiny', 'vad']);
    expect(await store.installed()).toEqual([]);
    expect(await store.isInstalled('base')).toBe(false);
  });
  it('download installs and logs; a second download does nothing', async () => {
    const { store, http, logger } = setup();
    const res = await store.download('base', opts());
    expect(res).toEqual({
      ok: true,
      value: { id: 'base', engine: 'whisper', files: ['base/base.bin'], builtIn: false },
    });
    expect(await store.isInstalled('base')).toBe(true);
    expect((await store.installed()).map((m) => m.id)).toEqual(['base']);
    expect(logger.events('download_finished')[0]?.fields).toMatchObject({ model: 'base', result: 'ok' });
    await store.download('base', opts());
    expect(http.requests).toHaveLength(1);
  });
  it('two concurrent downloads of one id share a single download', async () => {
    const { store, http, files } = setup();
    const [a, b] = await Promise.all([store.download('base', opts()), store.download('base', opts())]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(await store.isInstalled('base')).toBe(true);
    expect(await files.read('base/base.bin')).toEqual(body);
    expect(http.requests).toHaveLength(1);
  });
  it('unknown id → unknown_model', async () => {
    expect(await setup().store.download('nope', opts())).toEqual({ ok: false, error: 'unknown_model' });
  });
  it('a failed download logs the error code as the result', async () => {
    const { store, http, logger } = setup();
    http.route('https://x.example/tiny', { error: 'network' });
    expect(await store.download('tiny', opts())).toEqual({ ok: false, error: 'download_failed' });
    expect(logger.events('download_finished')[0]?.fields.result).toBe('download_failed');
  });
  it('VAD is installable but is not a speech model', async () => {
    const { store } = setup();
    expect(await store.download('vad', opts())).toEqual({ ok: true, value: null });
    expect(await store.isInstalled('vad')).toBe(true);
    expect(await store.installed()).toEqual([]);
  });
  it('built-in models show as built-in and cannot be deleted', async () => {
    const { store, builtIn } = setup();
    await builtIn.writeAtomic('tiny/tiny.bin', body);
    expect(await store.installed()).toEqual([
      { id: 'tiny', engine: 'whisper', files: ['tiny/tiny.bin'], builtIn: true },
    ]);
    expect(await store.remove('tiny')).toEqual({ ok: false, error: 'built_in' });
    expect(await store.isInstalled('tiny')).toBe(true);
  });
  it('remove deletes a downloaded model; missing → not_installed', async () => {
    const { store, files } = setup();
    await store.download('base', opts());
    expect(await store.remove('base')).toEqual({ ok: true, value: undefined });
    expect(files.paths()).toEqual([]);
    expect(await store.remove('base')).toEqual({ ok: false, error: 'not_installed' });
    expect(await store.remove('nope')).toEqual({ ok: false, error: 'not_installed' });
  });
  it('remove clears leftover parts of an interrupted download and reports not_installed', async () => {
    const { store, files } = setup();
    await files.append('base/base.bin.part', body.slice(0, 3));
    expect(await store.remove('base')).toEqual({ ok: false, error: 'not_installed' });
    expect(files.paths()).toEqual([]);
  });
  it('a half-written model (wrong size) is not installed', async () => {
    const { store, files } = setup();
    await files.writeAtomic('base/base.bin', body.slice(0, 3));
    expect(await store.isInstalled('base')).toBe(false);
  });
});
