// Crypto fake: a reversible scramble, so stored bytes never contain the plain text (the history marker test, §8.4)
// while tests stay deterministic. Not encryption; the real adapter (S5) uses Electron safeStorage.
import type { Crypto } from '../ports';

const HEADER = [0x46, 0x4b, 0x43, 0x31]; // 'FKC1'
const KEY = 0xa5;

export class FakeCrypto implements Crypto {
  /** False simulates "encryption unavailable" (§4.8: history stays in memory only). */
  isAvailable: boolean;

  constructor(available = true) {
    this.isAvailable = available;
  }

  async available(): Promise<boolean> {
    return this.isAvailable;
  }

  async encrypt(s: string): Promise<Uint8Array> {
    if (!this.isAvailable) throw new Error('encryption unavailable');
    const plain = new TextEncoder().encode(s);
    const out = new Uint8Array(HEADER.length + plain.length);
    out.set(HEADER);
    plain.forEach((b, i) => {
      out[HEADER.length + i] = b ^ KEY ^ (i & 0xff);
    });
    return out;
  }

  async decrypt(b: Uint8Array): Promise<string> {
    if (!this.isAvailable) throw new Error('encryption unavailable');
    if (b.length < HEADER.length || HEADER.some((x, i) => b[i] !== x)) throw new Error('not fake-encrypted data');
    const body = b.subarray(HEADER.length).map((x, i) => x ^ KEY ^ (i & 0xff));
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  }
}
