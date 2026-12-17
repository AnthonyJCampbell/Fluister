// S34 Done when: `visual:accept` copies only actual images from a downloaded `test-reports-e2e` artifact, to the right
// baseline names, and refuses anything else (SPEC §8.7).
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acceptBaselines, planAccept } from './visual-accept.mjs';

/** The 8-byte PNG signature plus a little body: enough for the script's check. */
const png = (marker: string): Buffer =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(marker)]);

let dir: string;
let artifact: string;
let baselines: string;

async function put(rel: string, body: Buffer | string = png(rel)): Promise<void> {
  const file = path.join(artifact, ...rel.split('/'));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body);
}

const listBaselines = (): string[] =>
  existsSync(baselines)
    ? readdirSync(baselines, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => path.relative(baselines, path.join(d.parentPath, d.name)).split(path.sep).join('/'))
        .sort()
    : [];

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fluister-visual-accept-'));
  artifact = path.join(dir, 'test-reports-e2e');
  baselines = path.join(dir, 'baselines');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('visual:accept', () => {
  it('copies each actual image to <screen>/<variant>.png and nothing else', async () => {
    const slug = 'settings.visual.ts-Settings-General-light';
    await put(`test-results/visual/${slug}/settings/general-light-actual.png`);
    await put(`test-results/visual/${slug}/settings/general-light-expected.png`);
    await put(`test-results/visual/${slug}/settings/general-light-diff.png`);
    await put(`test-results/visual/${slug}/error-context.md`, 'not an image');
    await put('test-results/visual/gallery.visual.ts-Gallery-dark/gallery/dark-actual.png');
    await put('playwright-report/visual/data/abc123.png');
    await put('playwright-report/visual/index.html', '<html></html>');

    const plan = await planAccept(artifact, baselines);
    expect(plan.refused).toEqual([]);
    expect(plan.copies.map((c) => path.relative(baselines, c.to).split(path.sep).join('/')).sort()).toEqual([
      'gallery/dark.png',
      'settings/general-light.png',
    ]);

    const result = await acceptBaselines(artifact, baselines);
    expect(result.refused).toEqual([]);
    expect(listBaselines()).toEqual(['gallery/dark.png', 'settings/general-light.png']);
    // The actual image, not the expected one or the diff.
    expect(await readFile(path.join(baselines, 'settings', 'general-light.png'))).toEqual(
      png(`test-results/visual/${slug}/settings/general-light-actual.png`),
    );
  });

  it('replaces an existing baseline', async () => {
    await mkdir(path.join(baselines, 'overlay'), { recursive: true });
    await writeFile(path.join(baselines, 'overlay', 'done-light.png'), png('old'));
    await put('test-results/visual/overlay.visual.ts-Overlay-done/overlay/done-light-actual.png', png('new'));
    expect((await acceptBaselines(artifact, baselines)).refused).toEqual([]);
    expect(await readFile(path.join(baselines, 'overlay', 'done-light.png'))).toEqual(png('new'));
  });

  it('accepts the test-results folder itself and takes the last retry of a test', async () => {
    await put('test-results/visual/welcome.visual.ts-Welcome-light/welcome/light-actual.png', png('first'));
    await put('test-results/visual/welcome.visual.ts-Welcome-light-retry1/welcome/light-actual.png', png('retry'));
    const result = await acceptBaselines(path.join(artifact, 'test-results'), baselines);
    expect(result.refused).toEqual([]);
    expect(listBaselines()).toEqual(['welcome/light.png']);
    expect(await readFile(path.join(baselines, 'welcome', 'light.png'))).toEqual(png('retry'));
  });

  it.each([
    ['an actual image outside test-results/visual', 'test-results/settings-e2e-chromium/shot-actual.png'],
    ['a name that is not <screen>/<variant>', 'test-results/visual/t/settings/pages/general-actual.png'],
    ['an image right under the test folder', 'test-results/visual/t/general-actual.png'],
    ['a name with capitals or spaces', 'test-results/visual/t/settings/General Light-actual.png'],
    ['a name with dots', 'test-results/visual/t/settings/general.light-actual.png'],
  ])('refuses %s and copies nothing at all', async (_what, bad) => {
    await put('test-results/visual/t/gallery/light-actual.png');
    await put(bad);
    const result = await acceptBaselines(artifact, baselines);
    expect(result.refused.map((r) => r.file.split(path.sep).join('/'))).toEqual([
      path
        .join(artifact, ...bad.split('/'))
        .split(path.sep)
        .join('/'),
    ]);
    expect(listBaselines()).toEqual([]);
  });

  it('refuses a file named -actual.png that is not a PNG', async () => {
    await put('test-results/visual/t/settings/about-light-actual.png', 'GIF89a fake');
    const result = await acceptBaselines(artifact, baselines);
    expect(result.refused).toHaveLength(1);
    expect(result.refused[0]!.reason).toMatch(/PNG/);
    expect(listBaselines()).toEqual([]);
  });

  it('refuses two different tests that write the same baseline', async () => {
    await put('test-results/visual/a.visual.ts-one/settings/general-light-actual.png');
    await put('test-results/visual/b.visual.ts-two/settings/general-light-actual.png');
    const result = await acceptBaselines(artifact, baselines);
    expect(result.refused).toHaveLength(2);
    expect(listBaselines()).toEqual([]);
  });

  it('refuses a folder without actual images, and a folder that does not exist', async () => {
    await put('playwright-report/visual/index.html', '<html></html>');
    expect((await acceptBaselines(artifact, baselines)).refused[0]!.reason).toMatch(/no actual images/i);
    expect((await acceptBaselines(path.join(dir, 'missing'), baselines)).refused[0]!.reason).toMatch(/not a folder/i);
    expect(listBaselines()).toEqual([]);
  });
});
