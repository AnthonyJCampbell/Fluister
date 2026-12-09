import { describe, expect, it } from 'vitest';
import { SafeStorageCrypto, type SafeStorageLike } from './crypto';

/** A stand-in for Electron's safeStorage: reverses the bytes. */
function standIn(available = true): SafeStorageLike {
  return {
    isAsyncEncryptionAvailable: () => Promise.resolve(available),
    encryptStringAsync: (s) => Promise.resolve(Buffer.from(s, 'utf8').reverse()),
    decryptStringAsync: (b) =>
      Promise.resolve({ result: Buffer.from(b).reverse().toString('utf8'), shouldReEncrypt: false }),
  };
}

describe('SafeStorageCrypto', () => {
  it('round-trips text, including non-ASCII, as bytes', async () => {
    const c = new SafeStorageCrypto(standIn());
    const enc = await c.encrypt('naïve café – ünï');
    expect(enc).toBeInstanceOf(Uint8Array);
    expect(await c.decrypt(enc)).toBe('naïve café – ünï');
  });

  it('reports availability, and false when safeStorage throws', async () => {
    expect(await new SafeStorageCrypto(standIn(true)).available()).toBe(true);
    expect(await new SafeStorageCrypto(standIn(false)).available()).toBe(false);
    const broken: SafeStorageLike = { ...standIn(), isAsyncEncryptionAvailable: () => Promise.reject(new Error('x')) };
    expect(await new SafeStorageCrypto(broken).available()).toBe(false);
  });
});
