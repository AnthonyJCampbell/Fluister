// node fetch-engine.mjs [--tag bNNNN]
// Downloads the CPU and BLAS Windows assets of the latest `bNNNN` whisper.cpp prerelease into the dev cache,
// computes their SHA-256 (and compares it with the digest GitHub publishes), unpacks them and writes
// results/engine.json: tag, asset, url, sha256, size and the file list of each.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { download } from './lib/download.mjs';
import { DEV_CACHE, RESULTS_DIR, engineDir } from './lib/paths.mjs';

export const ASSETS = { cpu: 'whisper-bin-x64.zip', blas: 'whisper-blas-bin-x64.zip' };

export function pickRelease(releases, tag = null) {
  const candidates = releases.filter((r) => /^b\d+$/.test(r.tag_name)
    && Object.values(ASSETS).every((name) => r.assets.some((a) => a.name === name)));
  if (tag) return candidates.find((r) => r.tag_name === tag) ?? null;
  return candidates.sort((a, b) => Number(b.tag_name.slice(1)) - Number(a.tag_name.slice(1)))[0] ?? null;
}

function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p).replaceAll('\\', '/'));
    }
  };
  walk(dir);
  return out.sort();
}

async function main() {
  const { values } = parseArgs({ options: { tag: { type: 'string' } } });
  const res = await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=30', {
    headers: { accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  const release = pickRelease(await res.json(), values.tag);
  if (!release) throw new Error('no bNNNN release with both Windows assets');
  const tag = release.tag_name;
  const result = { tag, publishedAt: release.published_at, assets: {} };
  for (const [variant, name] of Object.entries(ASSETS)) {
    const asset = release.assets.find((a) => a.name === name);
    const zip = join(DEV_CACHE, 'engine', tag, name);
    const { sha256, bytes } = await download(asset.browser_download_url, zip);
    const githubDigest = asset.digest?.replace(/^sha256:/, '') ?? null;
    if (githubDigest && githubDigest !== sha256) throw new Error(`${name}: computed ${sha256}, GitHub says ${githubDigest}`);
    const dir = engineDir(tag, variant);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
      // Windows' own bsdtar (Git's GNU tar would read `C:` as a remote host).
      const tar = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
      execFileSync(tar, ['-xf', zip, '-C', dir]);
    }
    const files = listFiles(dir);
    result.assets[variant] = {
      asset: name, url: asset.browser_download_url, sha256, githubDigestMatches: githubDigest ? true : null,
      size: bytes, files, hasServer: files.some((f) => /(^|\/)whisper-server\.exe$/.test(f)),
    };
    console.log(`${variant}: ${name} ${sha256} ${bytes} bytes, ${files.length} files, server: ${result.assets[variant].hasServer}`);
  }
  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(join(RESULTS_DIR, 'engine.json'), `${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1]?.endsWith('fetch-engine.mjs')) await main();
