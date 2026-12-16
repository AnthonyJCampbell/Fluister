// SPEC §8.4: the downloader's routes against a local server: ok, slow, drop, wrong hash, 404, http redirect,
// no content-length. Also the full path: createModelStore + this adapter.
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeHasher, MemoryFileStore } from '@fluister/core/contracts/fakes/index';
import type { CatalogEntry } from '@fluister/core/contracts/catalog';
import { createModelStore } from '@fluister/core/models/model-store';
import { startTestServer, type TestServer } from '../../../../../test-support/http-server';
import { createHttp } from './http';

const PAYLOAD = Buffer.from('x'.repeat(50_000));
const SHA = createHash('sha256').update(PAYLOAD).digest('hex');
let server: TestServer;

beforeAll(async () => {
  server = await startTestServer({
    '/ok': (_req, res) => {
      res.writeHead(200, { 'content-length': PAYLOAD.length }).end(PAYLOAD);
    },
    '/slow': async (_req, res) => {
      res.writeHead(200, { 'content-length': PAYLOAD.length });
      for (let i = 0; i < 5; i++) {
        res.write(PAYLOAD.subarray(i * 10_000, (i + 1) * 10_000));
        await new Promise((r) => setTimeout(r, 20));
      }
      res.end();
    },
    '/drop': (_req, res) => {
      res.writeHead(200, { 'content-length': PAYLOAD.length });
      res.write(PAYLOAD.subarray(0, 1000));
      setTimeout(() => res.destroy(), 20);
    },
    '/wrong': (_req, res) => {
      res.writeHead(200).end(Buffer.from('y'.repeat(PAYLOAD.length)));
    },
    '/range': (req, res) => {
      const m = /^bytes=(\d+)-$/.exec(String(req.headers.range ?? ''));
      if (m === null) {
        res.writeHead(200, { 'content-length': PAYLOAD.length }).end(PAYLOAD);
        return;
      }
      const from = Number(m[1]);
      if (from >= PAYLOAD.length) {
        res.writeHead(416, { 'content-range': `bytes */${PAYLOAD.length}` }).end();
        return;
      }
      const rest = PAYLOAD.subarray(from);
      res
        .writeHead(206, {
          'content-length': rest.length,
          'content-range': `bytes ${from}-${PAYLOAD.length - 1}/${PAYLOAD.length}`,
        })
        .end(rest);
    },
    '/flaky': (req, res) => {
      // The first plain request dies after 20 000 bytes; a ranged request is served like /range.
      const m = /^bytes=(\d+)-$/.exec(String(req.headers.range ?? ''));
      if (m === null) {
        res.writeHead(200, { 'content-length': PAYLOAD.length });
        res.write(PAYLOAD.subarray(0, 20_000));
        setTimeout(() => res.destroy(), 20);
        return;
      }
      const from = Number(m[1]);
      res
        .writeHead(206, {
          'content-length': PAYLOAD.length - from,
          'content-range': `bytes ${from}-${PAYLOAD.length - 1}/${PAYLOAD.length}`,
        })
        .end(PAYLOAD.subarray(from));
    },
    '/badrange': (_req, res) => {
      res.writeHead(206, { 'content-length': 10, 'content-range': 'bytes 0-9/50000' }).end(PAYLOAD.subarray(0, 10));
    },
    '/http-redirect': (_req, res) => {
      res.writeHead(302, { location: `${server.url}/ok` }).end();
    },
    '/nolength': (_req, res) => {
      res.writeHead(200, { 'transfer-encoding': 'chunked' });
      res.write(PAYLOAD.subarray(0, 25_000));
      res.end(PAYLOAD.subarray(25_000));
    },
  });
});
afterAll(() => server.close());

const http = () => createHttp({ allowLoopbackHttp: true });
const signal = () => new AbortController().signal;
async function readAll(it: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const c of it) parts.push(c);
  return Buffer.concat(parts);
}

describe('http adapter', () => {
  it('ok: streams the body and reports bytes against the content length', async () => {
    const seen: [number, number | null][] = [];
    const res = await http().get(`${server.url}/ok`, { signal: signal(), onBytes: (n, t) => seen.push([n, t]) });
    if (!res.ok) throw new Error('expected ok');
    expect(await readAll(res.value)).toEqual(PAYLOAD);
    expect(seen.at(-1)).toEqual([PAYLOAD.length, PAYLOAD.length]);
  });
  it('slow: bytes arrive in several steps, only increasing', async () => {
    const seen: number[] = [];
    const res = await http().get(`${server.url}/slow`, { signal: signal(), onBytes: (n) => seen.push(n) });
    if (!res.ok) throw new Error('expected ok');
    await readAll(res.value);
    expect(seen.length).toBeGreaterThan(1);
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThan(seen[i - 1]!);
  });
  it('from: sends a Range header and reports 206 with only the rest', async () => {
    const seen: [number, number | null][] = [];
    const res = await http().get(`${server.url}/range`, {
      signal: signal(),
      from: 30_000,
      onBytes: (n, t) => seen.push([n, t]),
    });
    if (!res.ok) throw new Error('expected ok');
    expect(res.value.status).toBe(206);
    expect(await readAll(res.value)).toEqual(PAYLOAD.subarray(30_000));
    expect(seen.at(-1)).toEqual([20_000, 20_000]);
  });
  it('from on a server that ignores Range: status 200 with the whole file', async () => {
    const res = await http().get(`${server.url}/ok`, { signal: signal(), from: 30_000, onBytes: () => undefined });
    if (!res.ok) throw new Error('expected ok');
    expect(res.value.status).toBe(200);
    expect(await readAll(res.value)).toEqual(PAYLOAD);
  });
  it('from at the end → 416 → http_status; a 206 that starts elsewhere is refused', async () => {
    const at = await http().get(`${server.url}/range`, {
      signal: signal(),
      from: PAYLOAD.length,
      onBytes: () => undefined,
    });
    expect(at).toEqual({ ok: false, error: 'http_status' });
    const bad = await http().get(`${server.url}/badrange`, { signal: signal(), from: 100, onBytes: () => undefined });
    expect(bad).toEqual({ ok: false, error: 'http_status' });
  });
  it('without from there is no Range header and the status is 200', async () => {
    const res = await http().get(`${server.url}/range`, { signal: signal(), onBytes: () => undefined });
    if (!res.ok) throw new Error('expected ok');
    expect(res.value.status).toBe(200);
    expect(await readAll(res.value)).toEqual(PAYLOAD);
  });
  it('drop: the body stream throws', async () => {
    const res = await http().get(`${server.url}/drop`, { signal: signal(), onBytes: () => undefined });
    if (!res.ok) throw new Error('expected ok');
    await expect(readAll(res.value)).rejects.toThrow();
  });
  it('404 → http_status', async () => {
    expect(await http().get(`${server.url}/missing`, { signal: signal(), onBytes: () => undefined })).toEqual({
      ok: false,
      error: 'http_status',
    });
  });
  it('a redirect to http → redirect_not_https', async () => {
    expect(await http().get(`${server.url}/http-redirect`, { signal: signal(), onBytes: () => undefined })).toEqual({
      ok: false,
      error: 'redirect_not_https',
    });
  });
  it('no content-length: total is null', async () => {
    const totals: (number | null)[] = [];
    const res = await http().get(`${server.url}/nolength`, { signal: signal(), onBytes: (_n, t) => totals.push(t) });
    if (!res.ok) throw new Error('expected ok');
    expect(await readAll(res.value)).toEqual(PAYLOAD);
    expect(totals.every((t) => t === null)).toBe(true);
  });
  it('plain http is refused unless the loopback test option is on; non-loopback http never', async () => {
    const strict = createHttp();
    expect(await strict.get(`${server.url}/ok`, { signal: signal(), onBytes: () => undefined })).toEqual({
      ok: false,
      error: 'redirect_not_https',
    });
    expect(await http().get('http://example.com/a', { signal: signal(), onBytes: () => undefined })).toEqual({
      ok: false,
      error: 'redirect_not_https',
    });
  });
  it('an unreachable host → network', async () => {
    expect(await http().get('http://127.0.0.1:1/x', { signal: signal(), onBytes: () => undefined })).toEqual({
      ok: false,
      error: 'network',
    });
  });
  it('aborting rejects with AbortError', async () => {
    const ac = new AbortController();
    const res = await http().get(`${server.url}/slow`, { signal: ac.signal, onBytes: () => ac.abort() });
    if (!res.ok) throw new Error('expected ok');
    await expect(readAll(res.value)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('model store over the real adapter', () => {
  const entry = (id: string, route: string, sha256: string): CatalogEntry => ({
    id,
    engine: 'whisper',
    name: id,
    large: false,
    files: [{ name: `${id}.bin`, url: `${server.url}${route}`, sha256, size: PAYLOAD.length }],
  });
  it('downloads with the right hash; with the wrong content nothing is left', async () => {
    const files = new MemoryFileStore();
    const store = createModelStore({
      catalog: [entry('good', '/ok', SHA), entry('bad', '/wrong', SHA)],
      files,
      http: http(),
      hasher: new FakeHasher(),
    });
    const o = () => ({ signal: signal(), onProgress: () => undefined });
    expect((await store.download('good', o())).ok).toBe(true);
    expect(await store.download('bad', o())).toEqual({ ok: false, error: 'hash_mismatch' });
    expect(files.paths()).toEqual(['good/good.bin']);
  });
});

describe('resume over the real adapter', () => {
  it('a connection that drops mid-file is finished with a Range request and passes the whole-file hash', async () => {
    const { createHash } = await import('node:crypto');
    const files = new MemoryFileStore();
    const hasher = {
      sha256: () => {
        const h = createHash('sha256');
        return { update: (c: Uint8Array) => void h.update(c), digest: () => h.digest('hex') };
      },
    };
    const store = createModelStore({
      catalog: [
        {
          id: 'flaky',
          engine: 'whisper',
          name: 'flaky',
          large: false,
          files: [{ name: 'flaky.bin', url: `${server.url}/flaky`, sha256: SHA, size: PAYLOAD.length }],
        },
      ],
      files,
      http: http(),
      hasher,
    });
    const o = () => ({ signal: signal(), onProgress: () => undefined });
    expect(await store.download('flaky', o())).toEqual({ ok: false, error: 'download_failed' });
    expect(await files.size('flaky/flaky.bin.part')).toBeGreaterThan(0);
    expect((await store.download('flaky', o())).ok).toBe(true);
    expect(files.paths()).toEqual(['flaky/flaky.bin']);
    expect(await files.read('flaky/flaky.bin')).toEqual(new Uint8Array(PAYLOAD));
  });
});

describe('http adapter redirects (fetchImpl)', () => {
  const noop = () => undefined;
  const redirect = (status: number, location?: string): Response =>
    new Response(null, { status, headers: location === undefined ? {} : { location } });
  /** A fetch that answers from a list of responses and records every URL asked for. */
  function scripted(responses: Response[]) {
    const urls: string[] = [];
    const fetchImpl = (async (input: URL | string) => {
      urls.push(String(input));
      const next = responses.shift();
      if (!next) throw new Error('no more responses');
      return next;
    }) as typeof fetch;
    return { urls, fetchImpl };
  }
  const get = (fetchImpl: typeof fetch) =>
    createHttp({ fetchImpl }).get('https://a.example/start', { signal: signal(), onBytes: noop });

  it('follows an https redirect with an absolute Location', async () => {
    const { urls, fetchImpl } = scripted([redirect(302, 'https://b.example/file'), new Response('hi')]);
    const res = await get(fetchImpl);
    if (!res.ok) throw new Error('expected ok');
    expect((await readAll(res.value)).toString()).toBe('hi');
    expect(urls).toEqual(['https://a.example/start', 'https://b.example/file']);
  });
  it('follows a relative Location against the current URL', async () => {
    const { urls, fetchImpl } = scripted([redirect(302, '/other/file'), new Response('hi')]);
    expect((await get(fetchImpl)).ok).toBe(true);
    expect(urls[1]).toBe('https://a.example/other/file');
  });
  it('5 redirects are followed, a 6th is http_status', async () => {
    const hops = (n: number) => [
      ...Array.from({ length: n }, (_, i) => redirect(302, `https://a.example/h${i}`)),
      new Response('hi'),
    ];
    expect((await get(scripted(hops(5)).fetchImpl)).ok).toBe(true);
    expect(await get(scripted(hops(6)).fetchImpl)).toEqual({ ok: false, error: 'http_status' });
  });
  it('a 3xx without Location → http_status', async () => {
    expect(await get(scripted([redirect(302)]).fetchImpl)).toEqual({ ok: false, error: 'http_status' });
  });
});
