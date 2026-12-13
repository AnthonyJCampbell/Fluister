// The whisper-server client (SPEC §2 rule 4, §4.4.3). With desktop/src/main/adapters/http.ts, the only file in
// packages/ that may use the network (lint rule). It talks to 127.0.0.1 only: the address is fixed here, never taken
// from an argument. Audio goes from memory as WAV bytes in a multipart body; aborting closes the request.
import http from 'node:http';
import net from 'node:net';
import { LOOPBACK } from './args';

/** A free TCP port on 127.0.0.1 (the OS picks it; whisper-server binds it right after). */
export function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, LOOPBACK, () => {
      const address = srv.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      srv.close(() => (port > 0 ? resolve(port) : reject(new Error('no port'))));
    });
  });
}

export interface HttpAnswer {
  status: number;
  body: string;
}

/** A failed request: the connection could not be made or broke, or the caller aborted it. */
export class ServerRequestError extends Error {
  constructor(readonly reason: 'aborted' | 'connection') {
    super(reason === 'aborted' ? 'request aborted' : 'connection failed');
    this.name = 'ServerRequestError';
  }
}

function request(
  port: number,
  method: 'GET' | 'POST',
  pathName: string,
  body: Uint8Array | null,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<HttpAnswer> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new ServerRequestError('aborted'));
      return;
    }
    // agent: false → a fresh connection per request, so closing it really ends this request and nothing lingers.
    const req = http.request({ host: LOOPBACK, port, method, path: pathName, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', () => reject(new ServerRequestError(signal.aborted ? 'aborted' : 'connection')));
    });
    const onAbort = () => req.destroy();
    signal.addEventListener('abort', onAbort, { once: true });
    req.on('error', () => reject(new ServerRequestError(signal.aborted ? 'aborted' : 'connection')));
    req.on('close', () => signal.removeEventListener('abort', onAbort));
    if (body !== null) req.end(body);
    else req.end();
  });
}

/** GET / answers 200 once the server has loaded the model and listens. */
export async function serverReady(port: number, signal: AbortSignal): Promise<boolean> {
  try {
    const r = await request(port, 'GET', '/', null, {}, signal);
    return r.status === 200;
  } catch {
    return false;
  }
}

/** Builds a multipart/form-data body: the fields, then the audio as `file` (audio.wav, audio/wav). */
export function multipart(fields: readonly [string, string][], wav: Uint8Array, boundary: string): Uint8Array {
  const parts: Buffer[] = [];
  for (const [name, value] of fields) {
    parts.push(
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`, 'utf8'),
    );
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n`,
      'utf8',
    ),
    Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength),
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  );
  return Buffer.concat(parts);
}

/** POST /inference. Rejects with ServerRequestError when aborted or when the connection fails. */
export function postInference(
  port: number,
  fields: readonly [string, string][],
  wav: Uint8Array,
  signal: AbortSignal,
): Promise<HttpAnswer> {
  const boundary = `----fluister${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`;
  const body = multipart(fields, wav, boundary);
  return request(
    port,
    'POST',
    '/inference',
    body,
    { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': String(body.byteLength) },
    signal,
  );
}
