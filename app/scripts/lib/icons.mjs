// Brand mark, app.ico and tray icon set (SPEC §5.1), drawn from a few shapes in code so every run is byte-identical.
// Pure: returns file contents; scripts/make-icons.mjs writes them. No dependencies.
import { encodePng } from './png.mjs';

/** Must equal `accent` in desktop/src/ui/tokens.ts (a unit test checks it). */
export const ACCENT = [15, 108, 189];
const WHITE = [255, 255, 255];
const INK = [32, 32, 32];

/** Shapes are signed-distance functions on a 0..1 square: negative inside. */
const circle = (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) - r;
const roundedRect = (cx, cy, hw, hh, r) => (x, y) => {
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const union =
  (...fs) =>
  (x, y) =>
    Math.min(...fs.map((f) => f(x, y)));
const subtract = (a, b) => (x, y) => Math.max(a(x, y), -b(x, y));
/** Triangle with rounded corners: distance to an inset triangle, minus the radius. */
const triangle = (ax, ay, bx, by, cx, cy, r) => (x, y) => {
  const edge = (px, py, qx, qy) => {
    const dx = qx - px;
    const dy = qy - py;
    const t = Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - (px + t * dx), y - (py + t * dy));
  };
  const sign = (px, py, qx, qy) => (qx - px) * (y - py) - (qy - py) * (x - px);
  const s1 = sign(ax, ay, bx, by);
  const s2 = sign(bx, by, cx, cy);
  const s3 = sign(cx, cy, ax, ay);
  const inside = (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
  const d = Math.min(edge(ax, ay, bx, by), edge(bx, by, cx, cy), edge(cx, cy, ax, ay));
  return (inside ? -d : d) - r;
};

/** The brand glyph: three sound bars. */
const bars = (scale = 1) =>
  union(
    ...[
      [0.3, 0.17],
      [0.5, 0.31],
      [0.7, 0.17],
    ].map(([x, h]) => roundedRect(0.5 + (x - 0.5) * scale, 0.5, 0.07 * scale, h * scale, 0.07 * scale)),
  );

/** Tray glyphs differ by shape, not only colour (SPEC §5.1). */
export const TRAY_STATES = ['idle', 'recording', 'writing', 'error'];
const GLYPHS = {
  idle: bars(1.25),
  recording: circle(0.5, 0.5, 0.36),
  writing: union(circle(0.2, 0.5, 0.11), circle(0.5, 0.5, 0.11), circle(0.8, 0.5, 0.11)),
  error: subtract(
    triangle(0.5, 0.1, 0.94, 0.88, 0.06, 0.88, 0.04),
    union(roundedRect(0.5, 0.5, 0.05, 0.14, 0.05), circle(0.5, 0.75, 0.065)),
  ),
};
/** Glyph colours on a light taskbar, a dark taskbar and in high contrast (white on the system's black). */
export const TRAY_THEMES = { light: INK, dark: WHITE, hc: WHITE };
/** Tray sizes: 16 (100 %), 24 (150 %), 32 (200 %). */
export const TRAY_SIZES = [
  { size: 16, suffix: '' },
  { size: 24, suffix: '@1.5x' },
  { size: 32, suffix: '@2x' },
];
export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

const SAMPLES = 4;
/** Renders a signed-distance shape with 4×4 supersampling. colorAt(x, y) gives the RGB of a covered point. */
function render(size, shape, colorAt) {
  return encodePng(size, size, (px, py) => {
    let covered = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let sy = 0; sy < SAMPLES; sy++) {
      for (let sx = 0; sx < SAMPLES; sx++) {
        const x = (px + (sx + 0.5) / SAMPLES) / size;
        const y = (py + (sy + 0.5) / SAMPLES) / size;
        const hit = colorAt(x, y, shape(x, y));
        if (hit) {
          covered++;
          r += hit[0];
          g += hit[1];
          b += hit[2];
        }
      }
    }
    if (covered === 0) return [0, 0, 0, 0];
    return [
      Math.round(r / covered),
      Math.round(g / covered),
      Math.round(b / covered),
      Math.round((covered * 255) / (SAMPLES * SAMPLES)),
    ];
  });
}

const appBackground = roundedRect(0.5, 0.5, 0.5, 0.5, 0.22);
const appBars = bars(1);
function appIconPng(size) {
  return render(size, appBackground, (x, y, inside) => {
    if (inside > 0) return null;
    return appBars(x, y) <= 0 ? WHITE : ACCENT;
  });
}

function trayPng(state, color, size) {
  const glyph = GLYPHS[state];
  return render(size, glyph, (_x, _y, d) => (d <= 0 ? color : null));
}

/** ICO container holding PNG images (Vista and later; Windows and Electron read them). */
export function encodeIco(images) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = head.length + dir.length;
  images.forEach(({ size, png }, i) => {
    const o = i * 16;
    dir[o] = size >= 256 ? 0 : size;
    dir[o + 1] = size >= 256 ? 0 : size;
    dir.writeUInt16LE(1, o + 4); // planes
    dir.writeUInt16LE(32, o + 6); // bits per pixel
    dir.writeUInt32LE(png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([head, dir, ...images.map((i) => i.png)]);
}

const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

function markSvg() {
  const barRects = [
    [0.3, 0.17],
    [0.5, 0.31],
    [0.7, 0.17],
  ]
    .map(([x, h]) => {
      const s = 1;
      const w = 0.14 * s;
      const hh = h * 2 * s;
      return `  <rect x="${((x - 0.07) * 256).toFixed(2)}" y="${((0.5 - h) * 256).toFixed(2)}" width="${(w * 256).toFixed(2)}" height="${(hh * 256).toFixed(2)}" rx="${(0.07 * 256).toFixed(2)}" fill="${hex(WHITE)}"/>`;
    })
    .join('\n');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256" role="img" aria-label="Fluister">\n` +
    `  <rect width="256" height="256" rx="${(0.22 * 256).toFixed(2)}" fill="${hex(ACCENT)}"/>\n${barRects}\n</svg>\n`
  );
}

/** Every generated file, by path relative to packages/desktop/assets. Deterministic. */
export function generateAll() {
  const files = new Map();
  files.set('brand/mark.svg', Buffer.from(markSvg(), 'utf8'));
  files.set('brand/app.png', appIconPng(256));
  files.set('brand/app.ico', encodeIco(ICO_SIZES.map((size) => ({ size, png: appIconPng(size) }))));
  for (const state of TRAY_STATES) {
    for (const [theme, color] of Object.entries(TRAY_THEMES)) {
      for (const { size, suffix } of TRAY_SIZES) {
        files.set(`tray/${state}-${theme}${suffix}.png`, trayPng(state, color, size));
      }
    }
  }
  return files;
}
