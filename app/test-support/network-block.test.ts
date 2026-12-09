// The network block is installed by the Vitest setup file (not by this test), so these tests prove the wiring too.
import dgram from 'node:dgram';
import dns from 'node:dns';
import { resolve4 } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from './http-server';
import { BLOCKED_CODE, isLoopbackHost } from './network-block';

function errorOf(emitter: { once(e: 'error', cb: (err: NodeJS.ErrnoException) => void): unknown }) {
  return new Promise<NodeJS.ErrnoException>((resolve) => emitter.once('error', resolve));
}

/** fetch wraps socket errors in a TypeError; find our code anywhere in the cause chain. */
function codeInChain(err: unknown): string | undefined {
  let e: unknown = err;
  for (let i = 0; i < 5 && e; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

describe('network block (Vitest setup)', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer({ '/ok': (_req, res) => void res.end('ok') });
  });
  afterAll(() => server.close());

  it('blocks fetch to a public host', async () => {
    const err = await fetch('http://example.com/').then(
      () => null,
      (e: unknown) => e,
    );
    expect(codeInChain(err)).toBe(BLOCKED_CODE);
  });

  it('blocks http and https requests to public hosts and addresses', async () => {
    const a = http.get('http://93.184.216.34/');
    expect((await errorOf(a)).code).toBe(BLOCKED_CODE);
    const b = https.get('https://example.org/');
    expect((await errorOf(b)).code).toBe(BLOCKED_CODE);
  });

  it('blocks raw TCP and TLS sockets', async () => {
    expect((await errorOf(net.connect({ host: '1.1.1.1', port: 443 }))).code).toBe(BLOCKED_CODE);
    expect((await errorOf(net.connect(443, '8.8.8.8'))).code).toBe(BLOCKED_CODE);
    expect((await errorOf(tls.connect({ host: 'example.net', port: 443 }))).code).toBe(BLOCKED_CODE);
  });

  it('blocks DNS lookups of public names', async () => {
    await expect(dns.promises.lookup('example.com')).rejects.toMatchObject({ code: BLOCKED_CODE });
    const viaCallback = await new Promise<NodeJS.ErrnoException | null>((resolve) =>
      dns.lookup('example.com', (err) => resolve(err)),
    );
    expect(viaCallback?.code).toBe(BLOCKED_CODE);
  });

  it('blocks UDP sends to public addresses', () => {
    const sock = dgram.createSocket('udp4');
    try {
      expect(() => sock.send(Buffer.from('x'), 53, '8.8.8.8')).toThrow(expect.objectContaining({ code: BLOCKED_CODE }));
    } finally {
      sock.close();
    }
  });

  it('blocks connecting a UDP socket to a public address', () => {
    const sock = dgram.createSocket('udp4');
    try {
      expect(() => sock.connect(53, '192.0.2.1')).toThrow(expect.objectContaining({ code: BLOCKED_CODE }));
    } finally {
      sock.close();
    }
  });

  it('blocks DNS queries for public names (module functions and Resolver instances)', async () => {
    const blocked = { code: BLOCKED_CODE };
    await expect(dns.promises.resolve4('example.com')).rejects.toMatchObject(blocked);
    await expect(dns.promises.resolve('example.com', 'MX')).rejects.toMatchObject(blocked);
    await expect(new dns.promises.Resolver().resolve4('example.com')).rejects.toMatchObject(blocked);
    await expect(resolve4('example.com')).rejects.toMatchObject(blocked);
    const viaCallback = (query: (cb: (err: NodeJS.ErrnoException | null) => void) => void) =>
      new Promise<NodeJS.ErrnoException | null>((done) => query(done));
    expect((await viaCallback((cb) => dns.resolve4('example.com', cb)))?.code).toBe(BLOCKED_CODE);
    expect((await viaCallback((cb) => new dns.Resolver().resolve4('example.com', cb)))?.code).toBe(BLOCKED_CODE);
    expect((await viaCallback((cb) => dns.reverse('192.0.2.1', cb)))?.code).toBe(BLOCKED_CODE);
  });

  it('allows loopback: the local test server answers on 127.0.0.1 and localhost', async () => {
    const res = await fetch(`${server.url}/ok`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
    const port = new URL(server.url).port;
    const viaName = await fetch(`http://localhost:${port}/ok`);
    expect(viaName.status).toBe(200);
    expect(server.requests.filter((r) => r.path === '/ok')).toHaveLength(2);
  });

  it.each([
    ['localhost', true],
    ['127.0.0.1', true],
    ['127.255.0.9', true],
    ['::1', true],
    ['[::1]', true],
    ['::ffff:127.0.0.1', true],
    ['', true],
    ['example.com', false],
    ['10.0.0.1', false],
    ['192.168.1.1', false],
    ['0.0.0.0', false],
    ['::ffff:8.8.8.8', false],
    ['127.example.com', false],
  ])('isLoopbackHost(%j) is %s', (host, expected) => {
    expect(isLoopbackHost(host)).toBe(expected);
  });
});
