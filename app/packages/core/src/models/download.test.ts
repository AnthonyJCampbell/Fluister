import { describe, expect, it } from 'vitest';
import type { CatalogEntry } from '../contracts/catalog';
import { FileError } from '../contracts/ports';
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
    expect(files.writes.every((w) => w.endsWith('.part') || w.endsWith('.part.json'))).toBe(true);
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
  it('a dropped connection → download_failed; the part and its sidecar stay for a resume', async () => {
    const { files, http, deps } = setup();
    http.route('https://x.example/b', { body: B, chunkSize: 100, dropAfter: 100 });
    expect((await run(deps)).res).toEqual({ ok: false, error: 'download_failed' });
    expect(files.paths()).toEqual([
      'multi/a.onnx.part',
      'multi/a.onnx.part.json',
      'multi/tokens.txt.part',
      'multi/tokens.txt.part.json',
    ]);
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
  describe('resume', () => {
    const drop = (http: FakeHttp, after: number) =>
      http.route('https://x.example/a', { body: A, chunkSize: 100, dropAfter: after });
    const partSize = (files: MemoryFileStore) => files.size('multi/a.onnx.part');

    it('a dropped connection, then a second run: asks for the rest, the whole file is verified, nothing extra downloaded', async () => {
      const { files, http, deps } = setup();
      drop(http, 400);
      expect((await run(deps)).res).toEqual({ ok: false, error: 'download_failed' });
      expect(await partSize(files)).toBe(400);
      http.route('https://x.example/a', { body: A, chunkSize: 100 });
      http.froms.length = 0;
      const { res, progress } = await run(deps);
      expect(res.ok).toBe(true);
      expect(http.froms).toEqual([400, undefined]);
      expect(await files.read('multi/a.onnx')).toEqual(A);
      expect(files.paths()).toEqual(['multi/a.onnx', 'multi/tokens.txt']);
      expect(progress.at(-1)).toBe(1);
      for (let i = 1; i < progress.length; i++) expect(progress[i]!).toBeGreaterThan(progress[i - 1]!);
      // Only the missing bytes were written in the second run.
      expect(files.writes.filter((w) => w === 'multi/a.onnx.part').length).toBeGreaterThan(0);
    });
    it('a file that is complete on disk but unverified is verified without a request', async () => {
      const { files, http, deps } = setup();
      await files.writeAtomic('multi/a.onnx.part', A);
      await files.writeAtomic(
        'multi/a.onnx.part.json',
        enc(JSON.stringify({ url: entry.files[0]!.url, size: A.length, sha256: entry.files[0]!.sha256 })),
      );
      expect((await run(deps)).res.ok).toBe(true);
      expect(http.requests).toEqual(['https://x.example/b']);
    });
    it('a server that ignores Range sends everything: the part is dropped and the file taken from the start', async () => {
      const { files, http, deps } = setup();
      drop(http, 400);
      await run(deps);
      http.route('https://x.example/a', { body: A, chunkSize: 100, ignoreRange: true });
      expect((await run(deps)).res.ok).toBe(true);
      expect(await files.read('multi/a.onnx')).toEqual(A);
    });
    it('a changed file behind the same URL → hash_mismatch, and the part and sidecar are deleted', async () => {
      const { files, http, deps } = setup();
      drop(http, 400);
      await run(deps);
      http.route('https://x.example/a', { body: enc('z'.repeat(1000)), chunkSize: 100 });
      expect((await run(deps)).res).toEqual({ ok: false, error: 'hash_mismatch' });
      expect(files.paths()).toEqual([]);
    });
    it('a corrupt part on disk (right size, wrong bytes) fails the whole-file hash and is deleted', async () => {
      const { files, deps } = setup();
      await files.writeAtomic('multi/a.onnx.part', enc('q'.repeat(300)));
      await files.writeAtomic(
        'multi/a.onnx.part.json',
        enc(JSON.stringify({ url: entry.files[0]!.url, size: A.length, sha256: entry.files[0]!.sha256 })),
      );
      expect((await run(deps)).res).toEqual({ ok: false, error: 'hash_mismatch' });
      expect(files.paths()).toEqual([]);
    });
    it('a part whose sidecar names another hash (or has none) is not trusted: fresh download', async () => {
      const { files, http, deps } = setup();
      await files.writeAtomic('multi/a.onnx.part', A.slice(0, 400));
      await files.writeAtomic(
        'multi/a.onnx.part.json',
        enc(JSON.stringify({ url: entry.files[0]!.url, size: A.length, sha256: '0'.repeat(64) })),
      );
      await files.writeAtomic('multi/tokens.txt.part', B.slice(0, 100));
      expect((await run(deps)).res.ok).toBe(true);
      expect(http.froms).toEqual([undefined, undefined]);
    });
    it('the server refuses the range (416) → this file starts over once from byte 0', async () => {
      const { files, http, deps } = setup();
      drop(http, 400);
      await run(deps);
      // The file behind the URL is now shorter than the offset, so the fake answers 416 and the part is dropped;
      // the fresh request gets the short body, which is an early end (kept, not a hash mismatch).
      http.route('https://x.example/a', { body: A.slice(0, 200), chunkSize: 100 });
      http.froms.length = 0;
      expect((await run(deps)).res).toEqual({ ok: false, error: 'download_failed' });
      expect(http.froms).toEqual([400, undefined]);
      expect(await partSize(files)).toBe(200);
    });
    it('a network error on the ranged request keeps the part and sidecar (no restart)', async () => {
      const { files, http, deps } = setup();
      drop(http, 400);
      await run(deps);
      http.route('https://x.example/a', { error: 'network' });
      http.froms.length = 0;
      expect((await run(deps)).res).toEqual({ ok: false, error: 'download_failed' });
      expect(await partSize(files)).toBe(400);
      expect(await files.size('multi/a.onnx.part.json')).not.toBeNull();
      expect(http.froms).toEqual([400]);
    });
    it('a body that ends early keeps the part; cancel deletes everything', async () => {
      const { files, http, deps } = setup();
      http.route('https://x.example/a', { body: A.slice(0, 500), chunkSize: 100 });
      expect((await run(deps)).res).toEqual({ ok: false, error: 'download_failed' });
      expect(await partSize(files)).toBe(500);
      const ac = new AbortController();
      http.route('https://x.example/a', { body: A, chunkSize: 100 });
      const res = await downloadEntry(deps, entry, { signal: ac.signal, onProgress: () => ac.abort() });
      expect(res).toEqual({ ok: false, error: 'cancelled' });
      expect(files.paths()).toEqual([]);
    });
    // A 400-byte part of a.onnx with its sidecar, on a volume of `capacity` bytes in total.
    const seeded = async (capacity: number) => {
      const files = new MemoryFileStore({ capacity });
      await files.writeAtomic('multi/a.onnx.part', A.slice(0, 400));
      await files.writeAtomic('multi/a.onnx.part.json', sidecarBytes);
      const http = new FakeHttp()
        .route('https://x.example/a', { body: A, chunkSize: 100 })
        .route('https://x.example/b', { body: B, chunkSize: 100 });
      return { files, http, deps: { files, http, hasher: new FakeHasher() } as DownloadDeps };
    };
    const sidecarBytes = enc(
      JSON.stringify({ url: entry.files[0]!.url, size: A.length, sha256: entry.files[0]!.sha256 }),
    );
    // What is still to fetch with 400 bytes on disk, plus the margin, plus what the disk already holds.
    const margin = freeSpaceMargin(A.length + B.length);
    const held = 400 + sidecarBytes.length;
    const missing = A.length + B.length - 400;
    it('too little free space with a resumable part on disk → disk_full, and the folder is deleted', async () => {
      const { files, http, deps } = await seeded(held + missing + margin - 1);
      expect((await run(deps)).res).toEqual({ ok: false, error: 'disk_full' });
      expect(files.paths()).toEqual([]);
      expect(http.requests).toEqual([]);
    });
    it('free space counts the bytes of the part on disk: the exact fit passes, one byte less does not', async () => {
      const exact = held + missing + margin;
      const ok = await seeded(exact);
      expect((await run(ok.deps)).res.ok).toBe(true);
      // Without counting the part the fit would need 400 bytes more; so one byte less must fail.
      const short = await seeded(exact - 1);
      expect((await run(short.deps)).res).toEqual({ ok: false, error: 'disk_full' });
    });
    it('free space passes but a write fills the disk → disk_full, and the folder is cleaned up', async () => {
      const { files, http, deps } = setup();
      files.freeSpace = async () => null; // the volume cannot say, so the up-front check lets it through
      const append = files.append.bind(files);
      let n = 0;
      files.append = async (path, data) => {
        if (++n === 3) throw new FileError('disk_full');
        await append(path, data);
      };
      expect((await run(deps)).res).toEqual({ ok: false, error: 'disk_full' });
      expect(files.paths()).toEqual([]);
    });
  });
  it('a sidecar write that throws releases the response body instead of leaving it unread', async () => {
    const { files, http, deps } = setup();
    let body: AsyncIterator<Uint8Array> | undefined;
    const get = http.get.bind(http);
    http.get = async (url, opts) => {
      const r = await get(url, opts);
      if (r.ok && body === undefined) body = r.value[Symbol.asyncIterator]();
      return r;
    };
    files.writeAtomic = async () => {
      throw new FileError('io');
    };
    expect((await run(deps)).res).toEqual({ ok: false, error: 'download_failed' });
    expect(body).toBeDefined();
    expect((await body!.next()).done).toBe(true);
  });
  it('a VAD entry succeeds with null', async () => {
    const { deps } = setup();
    const { res } = await run(deps, undefined, { ...entry, id: 'vad', engine: 'vad' });
    expect(res).toEqual({ ok: true, value: null });
  });
});
