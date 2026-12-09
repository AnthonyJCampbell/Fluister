// One migration per settings.json version (SPEC §4.10). `migrations[n]` turns a version-n file into version n+1.
// The current version is 1, so there is nothing to migrate yet; the first change to the schema adds `1: …` here,
// bumps SETTINGS_VERSION in ../schema.ts and adds a fixture file for the old version in ./fixtures/.

/** A parsed settings file, without its `version` field. */
export type RawSettings = Record<string, unknown>;
export type Migration = (old: RawSettings) => RawSettings;

export const migrations: Readonly<Record<number, Migration>> = {};

/**
 * Applies the migrations from `from` up to `to`. Returns null when a step is missing or throws, so the caller can
 * treat the file as unreadable instead of crashing.
 */
export function migrate(
  raw: RawSettings,
  from: number,
  to: number,
  steps: Readonly<Record<number, Migration>> = migrations,
): RawSettings | null {
  let current = raw;
  for (let v = from; v < to; v++) {
    const step = steps[v];
    if (step === undefined) return null;
    try {
      current = step(current);
    } catch {
      return null;
    }
  }
  return current;
}
