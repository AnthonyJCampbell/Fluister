// Real Hasher (SPEC §3.3): SHA-256 from Node's crypto module, lowercase hex.
import { createHash } from 'node:crypto';
import type { Hasher } from '@fluister/core/contracts/ports';

export class NodeHasher implements Hasher {
  sha256(): { update(chunk: Uint8Array): void; digest(): string } {
    const h = createHash('sha256');
    return {
      update: (chunk) => {
        h.update(chunk);
      },
      digest: () => h.digest('hex'),
    };
  }
}
