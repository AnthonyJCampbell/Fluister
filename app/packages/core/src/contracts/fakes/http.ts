// Http fake: canned responses by URL. A body is streamed in chunks; `onBytes` gets the bytes received so far and
// the total (null when the route hides its length). Aborting the signal makes the stream throw an AbortError.
import type { Http, HttpBody } from '../ports';
import type { Result } from '../types';

export type FakeRoute =
  | { body: Uint8Array; chunkSize?: number; hideLength?: boolean; dropAfter?: number; ignoreRange?: boolean }
  | { error: 'network' | 'http_status' | 'redirect_not_https' };

export class FakeHttp implements Http {
  readonly routes = new Map<string, FakeRoute>();
  /** Every URL requested, in order. */
  readonly requests: string[] = [];
  /** The `from` of every request, in order (undefined when none was given). */
  readonly froms: (number | undefined)[] = [];

  route(url: string, route: FakeRoute): this {
    this.routes.set(url, route);
    return this;
  }

  async get(
    url: string,
    opts: { signal: AbortSignal; from?: number; onBytes(n: number, total: number | null): void },
  ): Promise<Result<HttpBody, 'network' | 'http_status' | 'redirect_not_https'>> {
    this.requests.push(url);
    this.froms.push(opts.from);
    if (opts.signal.aborted) throw abortError();
    const route = this.routes.get(url);
    if (route === undefined) return { ok: false, error: 'http_status' };
    if ('error' in route) return { ok: false, error: route.error };
    const from = opts.from ?? 0;
    // Like a real server: Range past the end is 416 (http_status); a route can ignore Range and send everything.
    if (from > 0 && route.ignoreRange !== true) {
      if (from >= route.body.length) return { ok: false, error: 'http_status' };
      return { ok: true, value: withStatus(stream({ ...route, body: route.body.slice(from) }, opts), 206) };
    }
    return { ok: true, value: withStatus(stream(route, opts), 200) };
  }
}

function withStatus(it: AsyncGenerator<Uint8Array>, status: 200 | 206): HttpBody {
  return Object.assign(it, { status });
}

async function* stream(
  route: { body: Uint8Array; chunkSize?: number; hideLength?: boolean; dropAfter?: number },
  opts: { signal: AbortSignal; onBytes(n: number, total: number | null): void },
): AsyncGenerator<Uint8Array> {
  const size = Math.max(1, route.chunkSize ?? 4096);
  const total = route.hideLength === true ? null : route.body.length;
  let sent = 0;
  while (sent < route.body.length) {
    await Promise.resolve();
    if (opts.signal.aborted) throw abortError();
    if (route.dropAfter !== undefined && sent >= route.dropAfter) throw new Error('connection dropped');
    const chunk = route.body.slice(sent, sent + size);
    sent += chunk.length;
    opts.onBytes(sent, total);
    yield chunk;
  }
}

function abortError(): Error {
  const e = new Error('aborted');
  e.name = 'AbortError';
  return e;
}
