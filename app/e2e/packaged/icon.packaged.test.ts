// S21 "Done when" (SPEC §9, #110): Fluister.exe and the installer carry the icon from assets/brand/app.ico, not
// Electron's, and the exe's version info says Fluister. The icon is read the way Windows shows it
// (ExtractAssociatedIcon) from the exe and from app.ico itself, and the pixels are compared.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { DESKTOP_DIR, RELEASE_DIR, packagedExePath } from '../../test-support/paths';

const ICO = path.join(DESKTOP_DIR, 'assets', 'brand', 'app.ico');
const win = process.platform === 'win32';

const SCRIPT = `
Add-Type -AssemblyName System.Drawing
$icon = [System.Drawing.Icon]::ExtractAssociatedIcon($env:FLUISTER_ICON_FILE)
$bmp = $icon.ToBitmap()
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$sha = [System.Security.Cryptography.SHA256]::Create()
([BitConverter]::ToString($sha.ComputeHash($ms.ToArray()))).Replace('-', '') + ' ' + $bmp.Width
`;

function iconHash(file: string): string {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
    env: { ...process.env, FLUISTER_ICON_FILE: file },
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`could not read the icon of ${file}: ${r.stderr}`);
  return r.stdout.trim();
}

function versionInfo(file: string): { ProductName: string; FileDescription: string } {
  const r = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '$v = (Get-Item -LiteralPath $env:FLUISTER_FILE).VersionInfo; ConvertTo-Json @{ ProductName = $v.ProductName; FileDescription = $v.FileDescription }',
    ],
    { env: { ...process.env, FLUISTER_FILE: file }, encoding: 'utf8' },
  );
  if (r.status !== 0) throw new Error(`could not read the version info of ${file}: ${r.stderr}`);
  return JSON.parse(r.stdout) as { ProductName: string; FileDescription: string };
}

it('Fluister.exe carries the Fluister icon and says Fluister in its version info', (ctx) => {
  if (!win) return ctx.skip();
  const exe = packagedExePath();
  if (!existsSync(exe)) throw new Error(`no packaged app at ${exe}: run npm run build:dir first`);
  expect(iconHash(exe)).toBe(iconHash(ICO));
  const info = versionInfo(exe);
  expect(info.ProductName).toBe('Fluister');
  expect(info.FileDescription).toBe('Fluister');
});

it('the installer carries the Fluister icon (when npm run dist has built one)', (ctx) => {
  if (!win) return ctx.skip();
  const name = existsSync(RELEASE_DIR)
    ? readdirSync(RELEASE_DIR).find((n) => /^Fluister-Setup-.*\.exe$/.test(n))
    : undefined;
  if (name === undefined) {
    console.warn('SKIPPED: no installer in the release folder (npm run dist builds it).');
    return ctx.skip();
  }
  expect(iconHash(path.join(RELEASE_DIR, name))).toBe(iconHash(ICO));
});
