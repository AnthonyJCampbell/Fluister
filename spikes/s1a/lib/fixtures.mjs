// Finds the fixture clips: app/fixtures/audio/manifest.json if S2 has written it, else spikes/s1a/fixtures.json.
// Private clips come from FLUISTER_PRIVATE_FIXTURES; a missing one is reported, never silently passed.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEV_CACHE, PRIVATE_FIXTURES, REPO_DIR, SPIKE_DIR } from './paths.mjs';

export function loadManifest() {
  const s2 = join(REPO_DIR, 'app', 'fixtures', 'audio', 'manifest.json');
  if (existsSync(s2)) {
    const m = JSON.parse(readFileSync(s2, 'utf8'));
    const clips = (m.clips ?? m).map((c) => ({ id: c.id ?? c.file.replace(/\.[^.]+$/, ''), ...c, text: c.text ?? c.expectedText ?? '' }));
    return { source: 'app/fixtures/audio/manifest.json', clips };
  }
  return { source: 'spikes/s1a/fixtures.json', clips: JSON.parse(readFileSync(join(SPIKE_DIR, 'fixtures.json'), 'utf8')).clips };
}

/** Absolute path of a clip, or { missing: reason }. */
export function locate(clip) {
  if (clip.private) {
    const path = join(PRIVATE_FIXTURES, clip.file);
    if (existsSync(path)) return { path };
    const base = clip.file.replace(/\.[^.]+$/, '');
    const other = existsSync(PRIVATE_FIXTURES) ? readdirSync(PRIVATE_FIXTURES).find((f) => f.startsWith(`${base}.`)) : null;
    return { missing: other ? `found ${other}, but only WAV is read; save it as WAV` : 'not recorded yet' };
  }
  for (const path of [join(REPO_DIR, 'app', 'fixtures', 'audio', clip.file), join(DEV_CACHE, 'samples-s1d', clip.file),
    join(REPO_DIR, 'vendor', 'whisper.cpp', 'samples', clip.file)]) {
    if (existsSync(path)) return { path };
  }
  return { missing: 'public clip not found' };
}

/** Optional public Dutch clips (FLEURS, CC-BY-4.0) that S1d cached; for prep runs and extra Dutch data. */
export function fleursClips(count) {
  const list = join(DEV_CACHE, 'samples-s1d', 'fleurs-nl_nl-10.json');
  if (!count || !existsSync(list)) return [];
  return JSON.parse(readFileSync(list, 'utf8')).slice(0, count)
    .map((c) => ({ id: `fleurs-${c.name}`, file: c.file, path: c.file, public: true, language: 'nl', text: c.text }));
}
