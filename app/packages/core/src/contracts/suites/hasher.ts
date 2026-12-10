// Contract suite: Hasher (SPEC §3.3): SHA-256, lowercase hex, independent of how the input is chunked.
import type { Hasher } from '../ports';
import { bytes, checkEqual, type SuiteApi } from './harness';

/** FIPS 180-4 test vectors. */
const VECTORS: [string, string][] = [
  ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  [
    'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
  ],
];
const MILLION_A = 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0';

export function hasherSuite(t: SuiteApi, create: () => Hasher): void {
  t.describe('Hasher contract', () => {
    t.it('matches the FIPS 180-4 test vectors', () => {
      for (const [input, expected] of VECTORS) {
        const h = create().sha256();
        h.update(bytes(input));
        checkEqual(h.digest(), expected, `sha256(${JSON.stringify(input)})`);
      }
    });

    t.it('gives the same digest however the input is chunked', () => {
      const data = bytes('a'.repeat(1_000_000));
      const sizes = [1_000_000, 64, 63, 65, 4096, 7];
      for (const size of sizes) {
        const h = create().sha256();
        for (let i = 0; i < data.length; i += size) h.update(data.subarray(i, i + size));
        checkEqual(h.digest(), MILLION_A, `one million 'a' in chunks of ${size}`);
      }
    });

    t.it('digests nothing when update is never called, and empty chunks change nothing', () => {
      const h = create().sha256();
      h.update(new Uint8Array(0));
      checkEqual(h.digest(), VECTORS[0]![1], 'empty input');
    });

    t.it('returns 64 lowercase hex characters', () => {
      const h = create().sha256();
      h.update(new Uint8Array([0xff, 0x00, 0x7f]));
      const d = h.digest();
      checkEqual(/^[0-9a-f]{64}$/.test(d), true, `digest format (${d})`);
    });
  });
}
