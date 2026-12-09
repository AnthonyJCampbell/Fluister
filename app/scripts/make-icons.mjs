// npm run make:icons: brand mark SVG, app.ico and the tray icon set (SPEC §5.1). Deterministic: a second run
// changes nothing. Usage: node scripts/make-icons.mjs [--out <assets folder>]
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DESKTOP_DIR } from './lib/run.mjs';
import { generateAll } from './lib/icons.mjs';

const outFlag = process.argv.indexOf('--out');
const outDir = outFlag >= 0 ? path.resolve(process.argv[outFlag + 1] ?? '') : path.join(DESKTOP_DIR, 'assets');

const files = generateAll();
for (const [rel, data] of files) {
  const file = path.join(outDir, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, data);
}
console.log(`make:icons: wrote ${files.size} files to ${outDir}`);
