// Real Crypto (SPEC §3.3, §4.8): Electron's async safeStorage (DPAPI on Windows). The safeStorage object is injected,
// so this file imports nothing from Electron and a unit test can pass a stand-in.
import type { Crypto } from '@fluister/core/contracts/ports';

/** The part of Electron's `safeStorage` that this adapter uses. */
export interface SafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

export class SafeStorageCrypto implements Crypto {
  constructor(private readonly safeStorage: SafeStorageLike) {}

  async available(): Promise<boolean> {
    try {
      return await this.safeStorage.isAsyncEncryptionAvailable();
    } catch {
      return false;
    }
  }

  async encrypt(s: string): Promise<Uint8Array> {
    return new Uint8Array(await this.safeStorage.encryptStringAsync(s));
  }

  async decrypt(b: Uint8Array): Promise<string> {
    return (await this.safeStorage.decryptStringAsync(Buffer.from(b))).result;
  }
}
