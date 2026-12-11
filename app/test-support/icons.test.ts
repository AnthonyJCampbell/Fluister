// S10: `npm run make:icons` regenerates identical files, and the set has what SPEC §5.1 asks for.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs without types
import { ACCENT, generateAll, ICO_SIZES, TRAY_STATES, TRAY_THEMES } from '../scripts/lib/icons.mjs';
import { APP_DIR } from './paths';

const ASSETS = path.join(APP_DIR, 'packages', 'desktop', 'assets');
const files = generateAll() as Map<string, Buffer>;

/** Decodes the pixels of one of our PNGs (RGBA, filter 0) so the comparison does not depend on zlib's output. */
function pixels(png: Buffer): { width: number; height: number; data: Buffer } {
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  let off = 8;
  let width = 0;
  let height = 0;
  const idat: Buffer[] = [];
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.subarray(off + 4, off + 8).toString('ascii');
    const body = png.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
    }
    if (type === 'IDAT') idat.push(body);
    off += 12 + len;
  }
  return { width, height, data: inflateSync(Buffer.concat(idat)) };
}

function icoImages(ico: Buffer): { size: number; png: Buffer }[] {
  const count = ico.readUInt16LE(4);
  return Array.from({ length: count }, (_, i) => {
    const o = 6 + i * 16;
    const size = ico[o] === 0 ? 256 : (ico[o] as number);
    const len = ico.readUInt32LE(o + 8);
    const start = ico.readUInt32LE(o + 12);
    return { size, png: ico.subarray(start, start + len) };
  });
}

describe('make:icons', () => {
  it('is deterministic', () => {
    const again = generateAll() as Map<string, Buffer>;
    expect([...again.keys()]).toEqual([...files.keys()]);
    for (const [name, data] of files) expect(again.get(name)?.equals(data), name).toBe(true);
  });

  it('matches the committed files', () => {
    for (const [name, data] of files) {
      const committed = readFileSync(path.join(ASSETS, name));
      if (name.endsWith('.png')) expect(pixels(committed), name).toEqual(pixels(data));
      else if (name.endsWith('.ico')) {
        const a = icoImages(committed);
        const b = icoImages(data);
        expect(a.map((i) => i.size)).toEqual(b.map((i) => i.size));
        a.forEach((img, i) =>
          expect(pixels(img.png), `${name} ${img.size}`).toEqual(pixels((b[i] as { png: Buffer }).png)),
        );
      } else expect(committed.toString('utf8'), name).toBe(data.toString('utf8'));
    }
  });

  it('builds app.ico with 16 to 256 px', () => {
    const sizes = icoImages(files.get('brand/app.ico') as Buffer).map((i) => i.size);
    expect(sizes).toEqual(ICO_SIZES);
    expect(Math.min(...sizes)).toBe(16);
    expect(Math.max(...sizes)).toBe(256);
  });

  it('builds every tray state in light, dark and high contrast', () => {
    for (const state of TRAY_STATES as string[]) {
      for (const theme of Object.keys(TRAY_THEMES)) {
        for (const suffix of ['', '@1.5x', '@2x']) expect(files.has(`tray/${state}-${theme}${suffix}.png`)).toBe(true);
      }
    }
  });

  it('draws the four states with different shapes, not only different colours', () => {
    const masks = (TRAY_STATES as string[]).map((s) =>
      alphaMask(pixels(files.get(`tray/${s}-light@2x.png`) as Buffer).data),
    );
    for (let i = 0; i < masks.length; i++) {
      for (let j = i + 1; j < masks.length; j++) expect(masks[i]).not.toEqual(masks[j]);
    }
  });

  it('uses the accent from tokens.ts', () => {
    const tokens = readFileSync(path.join(APP_DIR, 'packages', 'desktop', 'src', 'ui', 'tokens.ts'), 'utf8');
    const hex = `#${(ACCENT as number[]).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    expect(tokens.toLowerCase()).toContain(`accent: '${hex}'`);
  });
});

/** Alpha channel of an unfiltered RGBA scanline buffer, binarised. */
function alphaMask(data: Buffer): number[] {
  const out: number[] = [];
  const stride = 32 * 4 + 1;
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) out.push((data[y * stride + 1 + x * 4 + 3] as number) > 127 ? 1 : 0);
  return out;
}
