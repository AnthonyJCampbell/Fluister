import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { resolveAppRequest, responseHeaders } from './protocol';
import { CSP } from './security';

vi.mock('electron', () => ({ protocol: {}, shell: {} }));

const root = path.resolve('/srv/renderer');

describe('resolveAppRequest', () => {
  it.each([
    ['app://fluister/probe/index.html', path.join(root, 'probe', 'index.html'), 'text/html; charset=utf-8'],
    ['app://fluister/probe/', path.join(root, 'probe', 'index.html'), 'text/html; charset=utf-8'],
    ['app://fluister/assets/probe-x1.js', path.join(root, 'assets', 'probe-x1.js'), 'text/javascript; charset=utf-8'],
    ['app://fluister/assets/a.css?v=1#x', path.join(root, 'assets', 'a.css'), 'text/css; charset=utf-8'],
    ['app://fluister/a%20b/index.html', path.join(root, 'a b', 'index.html'), 'text/html; charset=utf-8'],
    ['app://FLUISTER/probe/index.html', path.join(root, 'probe', 'index.html'), 'text/html; charset=utf-8'],
  ])('serves %s', (url, file, mime) => {
    expect(resolveAppRequest(url, root)).toEqual({ ok: true, file, mime });
  });

  it.each([
    ['app://other/probe/index.html', 403],
    ['app://fluister.evil/probe/index.html', 403],
    ['file:///C:/Windows/win.ini', 403],
    ['https://fluister/probe/index.html', 403],
    ['app://fluister/..%2f..%2fsecret.html', 403],
    ['app://fluister/%2e%2e%5csecret.html', 403],
    ['app://fluister/a%00.html', 403],
    ['app://fluister/%E0%A4%A.html', 400],
    ['not a url', 400],
    ['app://fluister/notes.txt', 404],
    ['app://fluister/noext', 404],
  ])('refuses %s with %i', (url, status) => {
    expect(resolveAppRequest(url, root)).toEqual({ ok: false, status });
  });

  it('never resolves outside the root, whatever the dot segments', () => {
    for (const p of ['../x.html', '../../x.html', 'a/../../x.html', '%2e%2e/x.html', '.%2e/x.html', '..\\x.html']) {
      const r = resolveAppRequest(`app://fluister/${p}`, root);
      if (r.ok) expect(r.file.startsWith(root + path.sep)).toBe(true);
    }
  });
});

describe('responseHeaders', () => {
  it('sends the CSP and nosniff on every response, with or without a body', () => {
    for (const h of [responseHeaders(), responseHeaders('text/html; charset=utf-8')]) {
      expect(h['Content-Security-Policy']).toBe(CSP);
      expect(h['X-Content-Type-Options']).toBe('nosniff');
    }
    expect(responseHeaders('image/png')['Content-Type']).toBe('image/png');
  });
});
