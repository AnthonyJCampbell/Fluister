import { describe, expect, it } from 'vitest';
import type { CatalogEntry } from '../contracts/catalog';
import { FakeHasher, FakeHttp, MemoryFileStore, sha256Hex } from '../contracts/fakes';
import { downloadEntry, freeSpaceMargin, type DownloadDeps } from './download';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const A = enc('a'.repeat(1000));
const B = enc('b'.repeat(300));
const entry: CatalogEntry = {
  id: 'multi',
  engine: 'parakeet',
  name: 'Multi',
  large: false,
  files: [
    { name: 'a.onnx', url: 'https://x.example/a', sha256: sha256Hex(A), size: A.length },
    { name: 'tokens.txt', url: 'https://x.example/b', sha256: sha256Hex(B), size: B.length },
  ],
};

function setup(capacity?: number) {
  const files = new MemoryFileStore(capacity === undefined ? {} : { capacity });
  const http = new FakeHttp()
    .route('https://x.example/a', { body: A, chunkSize: 100 })
    .route('https://x.example/b', { body: B, chunkSize: 100 });
  const deps: DownloadDeps = { files, http, hasher: new FakeHasher() };
  return { files, http, deps };
}

async function run(deps: DownloadDeps, signal: AbortSignal = new AbortController().signal, e: CatalogEntry = entry) {
  const progress: number[] = [];
  const res = await downloadEntry(deps, e, { signal, onProgress: (f) => progress.push(f) });
  return { res, progress };
}

describe('downloadEntry', () => {
  it('downloads every file of a multi-file model; final files appear only after verification', async () => {
    const { files, deps } = setup();
    const { res, progress } = await run(deps);
    expect(res).toEqual({
      ok: true,
      value: { id: 'multi', engine: 'parakeet', files: ['multi/a.onnx', 'multi/tokens.txt'], builtIn: false },
    });
    expect(files.paths()).toEqual(['multi/a.onnx', 'multi/tokens.txt']);
    expect(await files.read('multi/tokens.txt')).toEqual(B);
    expect(progress.at(-1)).toBe(1);
    for (let i = 1; i < progress.length; i++) expect(progress[i]!).toBeGreaterThan(progress[i - 1]!);
    expect(files.writes.every((w) => w.endsWith('.part'))).toBe(true);
  });
  it('works when the server hides the content length', async () => {
    const { files, http, deps } = setup();
    http.route('https://x.example/a', { body: A, chunkSize: 100, hideLength: true });
    expect((await run(deps)).res.ok).toBe(true);
    expect(files.paths()).toHaveLength(2);
  });
  it('wrong hash → hash_mismatch and nothing is left', async () => {
    const { files, http, deps } = setup();
    http.route('https://x.example/b', { body: enc('c'.repeat(300)) });
    expect((await run(deps)).res).toEqual({ ok: false, error: 'hash_mismatch' });
    expect(files.paths()).toEqual([]);
  });
  it('a body larger than the pinned size → hash_mismatch, and the .part never exceeds the size', async () => {
    const { files, http, deps } = setup();
    http.route('https://x.example/b', { body: enc('b'.repeat(5000)), chunkSize: 100 });
    let largest = 0;
    const append = files.append.bind(files);
    files.append = async (path, data) => {
      await append(path, data);
      if (path.endsWith('tokens.txt.part')) largest = Math.max(largest, (await files.size(path)) ?? 0);
    };
    expect((await run(deps)).res).toEqual({ ok: false, error: 'hash_mismatch' });
    expect(files.paths()).toEqual([]);
    expect(largest).toBeGreaterThan(0);
    expect(largest).toBeLessThanOrEqual(B.length);
  });
  it.each(['network', 'http_status', 'redirect_not_https'] as const)('http %s → download_failed', async (error) => {
    const { files, http, deps } = setup();
    http.route('https://x.example/a', { error });
    expect((await run(deps)).res).toEqual({ ok: false, error: 'download_failed' });
    expect(files.paths()).toEqual([]);
  });
  it('a dropped connection → download_failed, no .part left', async () => {
    const { files, http, deps } = setup();
    http.route('https://x.example/b', { body: B, chunkSize: 100, dropAfter: 100 });
    expect((await run(deps)).res).toEqual({ ok: false, error: 'download_failed' });
    expect(files.paths()).toEqual([]);
  });
  it('a full disk → disk_full', async () => {
    const { files, deps } = setup(500);
    expect((await run(deps)).res).toEqual({ ok: false, error: 'disk_full' });
    expect(files.paths()).toEqual([]);
  });
  it('checks free space first: too little -> disk_full before any write', async () => {
    const need = A.length + B.length + freeSpaceMargin(A.length + B.length);
    const { files, deps } = setup(need - 1);
    expect((await run(deps)).res).toEqual({ ok: false, error: 'disk_full' });
    expect(files.writes).toEqual([]);
  });
  it('enough free space (size plus margin) -> downloads', async () => {
    const need = A.length + B.length + freeSpaceMargin(A.length + B.length);
    const { deps } = setup(need * 2);
    expect((await run(deps)).res.ok).toBe(true);
  });
  it('the margin is 5 % but at least 64 MiB', () => {
    expect(freeSpaceMargin(1000)).toBe(64 * 1024 * 1024);
    expect(freeSpaceMargin(10 * 1024 ** 3)).toBe(Math.ceil(0.05 * 10 * 1024 ** 3));
  });
  it('another write error → download_failed', async () => {
    const { files, deps } = setup();
    files.failWrites = true;
    expect((await run(deps)).res).toEqual({ ok: false, error: 'download_failed' });
  });
  it('cancel in the middle → cancelled, nothing left', async () => {
    const { files, deps } = setup();
    const ac = new AbortController();
    let calls = 0;
    const res = await downloadEntry(deps, entry, {
      signal: ac.signal,
      onProgress: () => {
        if (++calls === 2) ac.abort();
      },
    });
    expect(res).toEqual({ ok: false, error: 'cancelled' });
    expect(files.paths()).toEqual([]);
  });
  it('already aborted → cancelled', async () => {
    const { deps } = setup();
    const ac = new AbortController();
    ac.abort();
    expect((await run(deps, ac.signal)).res).toEqual({ ok: false, error: 'cancelled' });
  });
  it('a VAD entry succeeds with null', async () => {
    const { deps } = setup();
    const { res } = await run(deps, undefined, { ...entry, id: 'vad', engine: 'vad' });
    expect(res).toEqual({ ok: true, value: null });
  });
});
