// Runs the packaged spike with --auto and writes its log to spikes/s1b/raw/.
// Usage: npm run auto [-- --dev]   (--dev runs the unpackaged app instead, for comparison)
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dev = process.argv.includes('--dev');
const rawDir = path.join(root, 'raw');
fs.mkdirSync(rawDir, { recursive: true });
const exe = dev ? path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe') : path.join(root, 'dist', 'win-unpacked', 'Fluister Spike.exe');
const args = dev ? [root, '--auto'] : ['--auto'];
if (!fs.existsSync(exe)) {
  console.error(`missing ${path.relative(root, exe)}; run npm run dist first`);
  process.exit(1);
}
const before = new Set(fs.readdirSync(rawDir));
const child = spawn(exe, args, { stdio: 'inherit', env: { ...process.env, S1B_LOG_DIR: rawDir } });
const timer = setTimeout(() => { console.error('timeout after 120 s'); child.kill(); }, 120000);
child.on('exit', (code) => {
  clearTimeout(timer);
  const added = fs.readdirSync(rawDir).filter((f) => !before.has(f) && f.endsWith('.jsonl'));
  console.log(`exit ${code}; new logs: ${added.join(', ') || 'none'}`);
  process.exit(code ?? 1);
});
