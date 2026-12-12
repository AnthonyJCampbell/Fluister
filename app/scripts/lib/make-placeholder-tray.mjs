// Writes packages/desktop/assets/tray/placeholder.png: a neutral 32×32 ring, readable on light and dark taskbars.
// S2's placeholder only; S10 (`npm run make:icons`) produces the real tray icon set.
// Usage: node scripts/lib/make-placeholder-tray.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { encodePng } from './png.mjs';

const SIZE = 32;
const c = (SIZE - 1) / 2;
const png = encodePng(SIZE, SIZE, (x, y) => {
  const d = Math.hypot(x - c, y - c);
  if (d <= 6) return [128, 128, 128, 255]; // inner dot
  if (d >= 11 && d <= 14.5) return [128, 128, 128, 255]; // ring
  return [0, 0, 0, 0];
});
const out = fileURLToPath(new URL('../../packages/desktop/assets/tray/placeholder.png', import.meta.url));
writeFileSync(out, png);
console.log(`wrote ${out} (${png.length} bytes)`);
