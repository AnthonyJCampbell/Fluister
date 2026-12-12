// File locations of SPEC §3.6 that Electron's app.getPath does not name. Pure, so it is unit-tested.
//   settings, history       <userData>/v2/
//   models (downloaded)     %LOCALAPPDATA%\Fluister\models\
//   models (built-in)       <resources>/models/ (packaged); the dev cache's models folder in dev runs (§3.2)
//   audio                   %LOCALAPPDATA%\Fluister\audio\<dictationId>\
// In test mode everything sits in FLUISTER_TEST_ROOT, so tests never touch the real folders.
import path from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;

export interface FluisterPaths {
  /** Root of the settings and history FileStore. */
  userDataV2: string;
  modelsDir: string;
  /** Read-only models shipped with the app, or null when there is no such folder. */
  builtInModelsDir: string | null;
  audioDir: string;
}

export interface PathInputs {
  userData: string;
  /** `process.resourcesPath`. */
  resourcesPath: string;
  isPackaged: boolean;
  env: Env;
  /** `os.homedir()`, for the fallback when LOCALAPPDATA is not set (not Windows). */
  homeDir: string;
  /** FLUISTER_TEST_ROOT in test mode, else null. */
  testRoot: string | null;
}

/** The shared dev cache of SPEC §3.2 (same rule as app/scripts/fetch-models.mjs). */
export function devCacheDir(env: Env, homeDir: string): string {
  const override = env['FLUISTER_DEV_CACHE'];
  if (override !== undefined && override !== '') return override;
  const base = env['LOCALAPPDATA'] ?? path.join(homeDir, '.cache');
  return path.join(base, 'Fluister-dev', 'cache');
}

export function fluisterPaths(p: PathInputs): FluisterPaths {
  const local =
    p.testRoot !== null
      ? path.join(p.testRoot, 'localAppData', 'Fluister')
      : path.join(p.env['LOCALAPPDATA'] ?? path.join(p.homeDir, '.local', 'share'), 'Fluister');
  let builtIn: string | null;
  if (p.testRoot !== null) builtIn = null;
  else if (p.isPackaged) builtIn = path.join(p.resourcesPath, 'models');
  else builtIn = path.join(devCacheDir(p.env, p.homeDir), 'models');
  return {
    userDataV2: path.join(p.userData, 'v2'),
    modelsDir: path.join(local, 'models'),
    builtInModelsDir: builtIn,
    audioDir: path.join(local, 'audio'),
  };
}
