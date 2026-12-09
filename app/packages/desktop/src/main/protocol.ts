// The app:// protocol (SPEC §3.5, D7): every renderer file is served from the Vite output, in dev, tests and release.
// There is no dev server and nothing is loaded with file://.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { protocol, type Session } from 'electron';
import { APP_HOST, APP_SCHEME, CSP } from './security';

const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
};

/** Must run before the app is ready. `standard` + `secure` give pages a secure context (needed by getUserMedia). */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true },
    },
  ]);
}

export type AppRequest = { ok: true; file: string; mime: string } | { ok: false; status: 400 | 403 | 404 };

/**
 * Maps app://fluister/<path> to a file under `root`. Refuses other hosts, encoded separators and anything that
 * resolves outside `root`. A path ending in "/" serves its index.html.
 */
export function resolveAppRequest(url: string, root: string): AppRequest {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, status: 400 };
  }
  // Chromium lower-cases the host of a standard scheme; Node's URL does not for non-special schemes.
  if (u.protocol !== `${APP_SCHEME}:` || u.host.toLowerCase() !== APP_HOST) return { ok: false, status: 403 };
  if (/%2f|%5c|%00/i.test(u.pathname)) return { ok: false, status: 403 };
  let rel: string;
  try {
    rel = decodeURIComponent(u.pathname);
  } catch {
    return { ok: false, status: 400 };
  }
  if (rel.includes('\\') || rel.includes('\0')) return { ok: false, status: 403 };
  if (rel.endsWith('/')) rel += 'index.html';
  const base = path.resolve(root);
  const file = path.resolve(base, `.${rel}`);
  if (file !== base && !file.startsWith(base + path.sep)) return { ok: false, status: 403 };
  const mime = MIME[path.extname(file).toLowerCase()];
  if (mime === undefined) return { ok: false, status: 404 };
  return { ok: true, file, mime };
}

/** Headers on every app:// response, errors included. */
export function responseHeaders(mime?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  };
  if (mime !== undefined) headers['Content-Type'] = mime;
  return headers;
}

/** Serves `root` (the renderer build output) on app://fluister/ for `session`. */
export function installAppProtocol(session: Session, root: string): void {
  session.protocol.handle(APP_SCHEME, async (request) => {
    const resolved = resolveAppRequest(request.url, root);
    if (!resolved.ok) return new Response(null, { status: resolved.status, headers: responseHeaders() });
    try {
      const body = await readFile(resolved.file);
      return new Response(body, { status: 200, headers: responseHeaders(resolved.mime) });
    } catch {
      return new Response(null, { status: 404, headers: responseHeaders() });
    }
  });
}
