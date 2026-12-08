// Blocks every non-loopback connection from tests (SPEC §3.7, §2.4). Installed for every Vitest project through
// network-block-setup.ts. net.Socket#connect is the one door http, https, tls and the built-in fetch (undici)
// all go through; DNS lookups and UDP sends are blocked too, so a test cannot even resolve a public name.
import dgram from 'node:dgram';
import dns from 'node:dns';
import net from 'node:net';

export const BLOCKED_CODE = 'ENETBLOCKED';

export class NetworkBlockedError extends Error {
  readonly code = BLOCKED_CODE;
  constructor(target: string) {
    super(`network blocked in tests: ${target} is not loopback`);
    this.name = 'NetworkBlockedError';
  }
}

/** Loopback hosts only: localhost, 127.0.0.0/8, ::1 (also IPv4-mapped). */
export function isLoopbackHost(host: string | undefined | null): boolean {
  if (host === undefined || host === null || host === '') return true; // Node's default host is localhost
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '::1' || h === '0:0:0:0:0:0:0:1') return true;
  const v4 = h.startsWith('::ffff:') ? h.slice(7) : h;
  return net.isIPv4(v4) && v4.startsWith('127.');
}

interface Target {
  host?: string | undefined;
  path?: string | undefined;
}

/** Works out where net.Socket#connect(...args) is going, for all its call shapes. */
function targetOf(args: unknown[]): Target {
  let first = args[0];
  // net internals may pass [options, cb] as one normalized array.
  if (Array.isArray(first)) first = first[0];
  if (typeof first === 'object' && first !== null) {
    const o = first as { host?: unknown; path?: unknown };
    return {
      host: typeof o.host === 'string' ? o.host : undefined,
      path: typeof o.path === 'string' ? o.path : undefined,
    };
  }
  if (typeof first === 'string' && Number.isNaN(Number(first))) return { path: first }; // IPC path / named pipe
  return { host: typeof args[1] === 'string' ? args[1] : undefined };
}

let installed: (() => void) | null = null;

/** Installs the block (idempotent). Returns a function that removes it. */
export function installNetworkBlock(): () => void {
  if (installed) return installed;
  const socketProto = net.Socket.prototype as unknown as { connect: (...a: unknown[]) => unknown };
  const origConnect = socketProto.connect;
  socketProto.connect = function connect(this: net.Socket, ...args: unknown[]) {
    const t = targetOf(args);
    if (t.path === undefined && !isLoopbackHost(t.host)) {
      const err = new NetworkBlockedError(String(t.host));
      process.nextTick(() => this.destroy(err));
      return this;
    }
    return origConnect.apply(this, args);
  };

  const origLookup = dns.lookup;
  const blockedLookup = function lookup(hostname: string, ...rest: unknown[]) {
    if (!isLoopbackHost(hostname)) {
      const cb = rest.find((r) => typeof r === 'function') as ((e: Error) => void) | undefined;
      const err = new NetworkBlockedError(hostname);
      if (cb) process.nextTick(() => cb(err));
      return {};
    }
    return (origLookup as (...a: unknown[]) => unknown)(hostname, ...rest);
  };
  (dns as { lookup: unknown }).lookup = blockedLookup;
  const origPromisesLookup = dns.promises.lookup;
  (dns.promises as { lookup: unknown }).lookup = (hostname: string, ...rest: unknown[]) =>
    isLoopbackHost(hostname)
      ? (origPromisesLookup as (...a: unknown[]) => unknown)(hostname, ...rest)
      : Promise.reject(new NetworkBlockedError(hostname));

  const udpProto = dgram.Socket.prototype as unknown as { send: (...a: unknown[]) => unknown };
  const origSend = udpProto.send;
  udpProto.send = function send(this: dgram.Socket, ...args: unknown[]) {
    const host = args.find((a, i) => i > 0 && typeof a === 'string') as string | undefined;
    if (!isLoopbackHost(host)) throw new NetworkBlockedError(String(host));
    return origSend.apply(this, args);
  };

  installed = () => {
    socketProto.connect = origConnect;
    (dns as { lookup: unknown }).lookup = origLookup;
    (dns.promises as { lookup: unknown }).lookup = origPromisesLookup;
    udpProto.send = origSend;
    installed = null;
  };
  return installed;
}
