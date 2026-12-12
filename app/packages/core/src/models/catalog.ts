// SPEC §4.9: reading and checking the pinned catalogue (app/models/catalog.json, written by `npm run pin:models`).
import type { CatalogEntry } from '../contracts/catalog';

const HEX64 = /^[0-9a-f]{64}$/;
/** A file name is one path segment: no folders, no '..', no drive letters. */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

/** Problems found in a catalogue; empty when it is sound. Never throws. */
export function catalogProblems(value: unknown): string[] {
  if (!Array.isArray(value)) return ['catalogue is not a list'];
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const [i, e] of (value as unknown[]).entries()) {
    const entry = e as Partial<CatalogEntry> | null;
    const where = `entry ${i}`;
    if (typeof entry !== 'object' || entry === null) {
      problems.push(`${where}: not an object`);
      continue;
    }
    if (typeof entry.id !== 'string' || !SAFE_NAME.test(entry.id)) problems.push(`${where}: bad id`);
    else if (ids.has(entry.id)) problems.push(`${entry.id}: duplicate id`);
    else ids.add(entry.id);
    const label = typeof entry.id === 'string' ? entry.id : where;
    if (entry.engine !== 'whisper' && entry.engine !== 'parakeet' && entry.engine !== 'vad') {
      problems.push(`${label}: bad engine`);
    }
    if (typeof entry.name !== 'string' || entry.name === '') problems.push(`${label}: no name`);
    if (typeof entry.large !== 'boolean') problems.push(`${label}: large must be a boolean`);
    if (!Array.isArray(entry.files) || entry.files.length === 0) {
      problems.push(`${label}: no files`);
      continue;
    }
    const names = new Set<string>();
    for (const f of entry.files) {
      if (typeof f.name !== 'string' || !SAFE_NAME.test(f.name)) problems.push(`${label}: bad file name`);
      else if (names.has(f.name)) problems.push(`${label}: duplicate file ${f.name}`);
      else names.add(f.name);
      if (typeof f.sha256 !== 'string' || !HEX64.test(f.sha256)) problems.push(`${label}/${f.name}: bad sha256`);
      if (typeof f.url !== 'string' || !f.url.startsWith('https://'))
        problems.push(`${label}/${f.name}: url not https`);
      else if (/\/resolve\//.test(f.url) && !/\/resolve\/[0-9a-f]{40}\//.test(f.url)) {
        problems.push(`${label}/${f.name}: url not pinned to a commit`);
      }
      if (typeof f.size !== 'number' || !Number.isInteger(f.size) || f.size <= 0) {
        problems.push(`${label}/${f.name}: bad size`);
      }
    }
  }
  return problems;
}

/** Returns the catalogue, or throws with every problem listed (a broken catalogue is a build error). */
export function parseCatalog(value: unknown): CatalogEntry[] {
  const problems = catalogProblems(value);
  if (problems.length > 0) throw new Error(`catalogue invalid: ${problems.join('; ')}`);
  return value as CatalogEntry[];
}

/** RTF per model id, from app/models/measured.json (S1a). */
export type MeasuredRtf = Readonly<Record<string, { rtf?: number } | undefined>>;
export type ModelLabel = 'recommended' | 'slow' | null;

/** §4.9 labels: the default is "Recommended"; measured RTF above 0.5 is "Slow on most laptops". */
export function modelLabel(id: string, defaultId: string, measured: MeasuredRtf): ModelLabel {
  if (id === defaultId) return 'recommended';
  const rtf = measured[id]?.rtf;
  return rtf !== undefined && rtf > 0.5 ? 'slow' : null;
}
