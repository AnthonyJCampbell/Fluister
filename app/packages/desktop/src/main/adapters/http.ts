// Http port (SPEC §3.3, §4.9): GET with streaming body. Only `https:` URLs, and only `https:` redirects (at most 5).
// `allowLoopbackHttp` exists for tests against app/test-support's server on 127.0.0.1: it allows the *first* URL to be
// plain http on a loopback address; redirects must still be https.
import type { Http } from '@fluister/core/contracts/ports';

export interface HttpAdapterOptions {
  allowLoopbackHttp?: boolean;
  fetchImpl?: typeof fetch;
}

const MAX_REDIRECTS = 5;
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

function isLoopbackHttp(url: URL): boolean {
  return url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === '[::1]');
}

export function createHttp(options: HttpAdapterOptions = {}): Http {
  const doFetch = options.fetchImpl ?? fetch;
  return {
    async get(url, opts) {
      let current: URL;
      try {
        current = new URL(url);
      } catch {
        return { ok: false, error: 'network' };
      }
      if (current.protocol !== 'https:' && !(options.allowLoopbackHttp === true && isLoopbackHttp(current))) {
        return { ok: false, error: 'redirect_not_https' };
      }
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        let res: Response;
        try {
          const ranged = opts.from !== undefined && opts.from > 0;
          res = await doFetch(current, {
            redirect: 'manual',
            signal: opts.signal,
            ...(ranged ? { headers: { range: `bytes=${opts.from}-` } } : {}),
          });
        } catch (e) {
          if (opts.signal.aborted) throw e;
          return { ok: false, error: 'network' };
        }
        if (REDIRECT_CODES.has(res.status)) {
          await res.body?.cancel().catch(() => undefined);
          const location = res.headers.get('location');
          let next: URL | null;
          try {
            next = location === null ? null : new URL(location, current);
          } catch {
            next = null;
          }
          if (next === null) return { ok: false, error: 'http_status' };
          if (next.protocol !== 'https:') return { ok: false, error: 'redirect_not_https' };
          current = next;
          continue;
        }
        if (res.status < 200 || res.status > 299 || res.body === null) {
          await res.body?.cancel().catch(() => undefined);
          return { ok: false, error: 'http_status' };
        }
        let status: 200 | 206 = 200;
        if (res.status === 206) {
          // A 206 must start where we asked; anything else would corrupt the file, so refuse it.
          const start = /^bytes (\d+)-/.exec(res.headers.get('content-range') ?? '')?.[1];
          if (opts.from === undefined || opts.from <= 0 || start === undefined || Number(start) !== opts.from) {
            await res.body.cancel().catch(() => undefined);
            return { ok: false, error: 'http_status' };
          }
          status = 206;
        }
        const header = res.headers.get('content-length');
        const total = header !== null && /^\d+$/.test(header) ? Number(header) : null;
        return { ok: true, value: Object.assign(body(res.body, total, opts.onBytes), { status }) };
      }
      return { ok: false, error: 'http_status' };
    },
  };
}

/** Locks the stream right away: an unread, unlocked response body can be cancelled by the runtime when the response
 * object is garbage collected, which ended a download with zero bytes whenever the caller was slow to start reading. */
function body(
  stream: ReadableStream<Uint8Array>,
  total: number | null,
  onBytes: (n: number, total: number | null) => void,
): AsyncGenerator<Uint8Array> {
  return read(stream.getReader(), total, onBytes);
}

async function* read(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  total: number | null,
  onBytes: (n: number, total: number | null) => void,
): AsyncGenerator<Uint8Array> {
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      onBytes(received, total);
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
